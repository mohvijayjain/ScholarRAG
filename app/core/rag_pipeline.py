import os
import time

from dotenv import load_dotenv
from pathlib import Path

from langchain_chroma import Chroma
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_nvidia_ai_endpoints import ChatNVIDIA
from sentence_transformers import CrossEncoder

from langchain_community.retrievers import BM25Retriever
from langchain_classic.retrievers import EnsembleRetriever
from langchain_core.documents import Document
from langsmith import traceable

from app.core.streaming import (
    answer_stream,
    backoff_seconds,
    retry_reason,
)
from app.core.tracing import (
    RetrieverHits,
    attach_langsmith_run,
    current_trace,
    start_trace,
)


# ============================================================
# ENV
# ============================================================

load_dotenv()


# ============================================================
# EMBEDDINGS
# ============================================================

embeddings = HuggingFaceEmbeddings(
    model_name="BAAI/bge-small-en-v1.5"
)


# ============================================================
# RERANKER
# ============================================================

# Rerank settings (see error.md, "Rerank is the slowest stage"):
# - each retriever returns RETRIEVE_K chunks, so the reranker scores up to 2 x RETRIEVE_K
# - each (question, chunk) pair is cut to RERANK_MAX_LENGTH tokens (default was 512)
# - keep at most RERANK_TOP_K chunks, and only those scoring at least RERANK_MIN_SCORE
#   (the best chunk is always kept, so the LLM never gets an empty context)
RETRIEVE_K = 10
RERANK_MAX_LENGTH = 256
RERANK_TOP_K = 4
RERANK_MIN_SCORE = 0.1


reranker = CrossEncoder(
    "BAAI/bge-reranker-base",
    max_length=RERANK_MAX_LENGTH
)



# ============================================================
# CHROMA DATABASE
# ============================================================

BASE_DIR = Path(__file__).resolve().parents[2]

CHROMA_PATH = (
    BASE_DIR
    / "database"
    / "chroma_db"
)


db = Chroma(
    persist_directory=str(CHROMA_PATH),
    embedding_function=embeddings
)



# ============================================================
# LOAD DOCUMENTS
# ============================================================

def load_documents():

    all_docs = db.get(
        include=[
            "documents",
            "metadatas"
        ]
    )


    docs = []


    print(
        "Chroma chunks loaded:",
        len(all_docs["documents"])
    )


    for text, metadata in zip(
        all_docs["documents"],
        all_docs["metadatas"]
    ):

        docs.append(

            Document(
                page_content=text,
                metadata=metadata
            )

        )


    return docs



documents = load_documents()



# ============================================================
# VECTOR RETRIEVER
# ============================================================

def get_vector_retriever(
    document_ids=None
):

    search_kwargs = {
        "k": RETRIEVE_K
    }


    if document_ids:

        if len(document_ids) == 1:

            search_kwargs["filter"] = {
                "document_id": document_ids[0]
            }

        else:

            search_kwargs["filter"] = {

                "$or":[

                    {
                        "document_id": doc_id
                    }

                    for doc_id in document_ids

                ]

            }


    return db.as_retriever(

        search_type="mmr",

        search_kwargs=search_kwargs

    )




# ============================================================
# BM25 RETRIEVER
# ============================================================

def get_bm25_retriever(
    document_ids=None
):


    current_documents = load_documents()


    filtered_documents = current_documents



    if document_ids:


        filtered_documents = [

            doc

            for doc in current_documents

            if doc.metadata.get(
                "document_id"
            ) in document_ids

        ]



    print(
        "BM25 documents:",
        len(filtered_documents)
    )



    if not filtered_documents:

        return None



    bm25 = BM25Retriever.from_documents(

        filtered_documents

    )


    bm25.k = RETRIEVE_K


    return bm25





# ============================================================
# GLOBAL RETRIEVER
# ============================================================

default_vector = get_vector_retriever()

default_bm25 = get_bm25_retriever()



retriever = EnsembleRetriever(

    retrievers=[

        default_vector,

        default_bm25

    ],


    weights=[

        0.6,

        0.4

    ]

)





# ============================================================
# NVIDIA LLM
# ============================================================

# Override with SCHOLARRAG_LLM_MODEL in .env when NVIDIA retires a model.
LLM_MODEL = os.getenv(
    "SCHOLARRAG_LLM_MODEL",
    "nvidia/nemotron-3.5-super-vl-120b-a12b"
)


llm = ChatNVIDIA(

    model=LLM_MODEL,

    temperature=0.2,

    max_completion_tokens=1024,

    timeout=200

).bind(
    # Nemotron reasons by default; on RAG prompts the reasoning can use the
    # whole token budget and return an empty answer, so turn it off.
    chat_template_kwargs={"enable_thinking": False}
)




# ============================================================
# RERANK
# ============================================================

@traceable(name="rerank", run_type="chain")
def rerank_docs(

    question,

    docs,

    top_k=RERANK_TOP_K,

    min_score=RERANK_MIN_SCORE

):


    pairs=[

        [

            question,

            doc.page_content

        ]

        for doc in docs

    ]


    scores = reranker.predict(
        pairs
    )


    ranked = sorted(

        zip(scores,docs),

        key=lambda x:x[0],

        reverse=True

    )


    # Keep up to top_k chunks that score at least min_score;
    # if none do, keep the single best one.
    kept = [

        doc

        for score,doc in ranked[:top_k]

        if score >= min_score

    ] or [

        doc

        for score,doc in ranked[:1]

    ]


    # Trace: every candidate with its score, and which ones were kept
    current_trace().record_rerank(ranked, len(kept))


    return kept





# ============================================================
# NVIDIA RETRY
# ============================================================

@traceable(name="llm_with_retry", run_type="chain")
def invoke_with_retry(

    prompt,

    max_retries=6

):


    trace = current_trace()


    for attempt in range(max_retries):

        trace.record_llm_attempt(attempt + 1)

        try:

            with trace.span("ChatNVIDIA", "llm", attempt=attempt + 1, model=LLM_MODEL) as attempt_span:

                response = llm.invoke(
                    prompt
                )

                usage = getattr(response, "usage_metadata", None) or {}

                if usage:

                    attempt_span["attrs"]["tokens_in"] = usage.get("input_tokens")
                    attempt_span["attrs"]["tokens_out"] = usage.get("output_tokens")

            return response


        except Exception as e:


            # "rate_limit" (429), "connection", or None = don't retry
            reason = retry_reason(e)

            if reason is None:

                raise


            wait = backoff_seconds(attempt)


            print(
                f"NVIDIA {reason}. Waiting {wait}s"
            )

            trace.record_llm_wait(attempt + 1, reason, wait)


            with trace.span("backoff", "wait", reason=reason, wait_s=wait, after_attempt=attempt + 1):

                time.sleep(wait)



    raise RuntimeError(
        "NVIDIA failed"
    )





# ============================================================
# ASK FUNCTION
# ============================================================

@traceable(name="ScholarRAG ask", run_type="chain")
def ask(

    question,

    document_ids=None,

    debug=False,

    trace_source="script"

):
    """Answer a question. Every call is saved as a trace in database/traces.db
    (see app/core/tracing.py) and, when LANGSMITH_TRACING=true, sent to LangSmith.
    The result includes "trace_id" (None when tracing is switched off)."""

    with start_trace(question, document_ids, source=trace_source) as trace:

        attach_langsmith_run(trace)

        result = _answer(question, document_ids, debug, trace)

        result["trace_id"] = trace.id

        return result





@traceable(name="ScholarRAG ask (stream)", run_type="chain")
def ask_stream(

    question,

    document_ids=None,

    trace_source="api"

):
    """Answer a question as events for /chat/stream: "sources" (after rerank),
    then "token" pieces, then "done" (or "error"). Saved as a trace like ask().
    See app/core/streaming.py."""

    yield from answer_stream(
        question,
        document_ids,
        prepare=_prepare,
        llm=llm,
        model=LLM_MODEL,
        source=trace_source,
        on_trace_start=attach_langsmith_run,
    )





def _answer(

    question,

    document_ids,

    debug,

    trace

):


    docs, prompt = _prepare(
        question,
        document_ids,
        trace,
        debug=debug
    )


    trace.model = LLM_MODEL

    trace.prompt = prompt


    with trace.stage("llm"):

        response = invoke_with_retry(
            prompt
        )


    trace.answer = response.content



    # -----------------------------
    # SOURCES
    # -----------------------------

    print(
        "\n========== SOURCES =========="
    )


    for i,doc in enumerate(docs):

        print(

f"""
{i+1}.
Paper: {doc.metadata.get('paper_name')}
Section: {doc.metadata.get('section')}
Page: {doc.metadata.get('page')}
"""

        )



    return {

        "answer":
        response.content,


        "retrieved_chunks":
        docs

    }





def _prepare(

    question,

    document_ids,

    trace,

    debug=False

):
    """Retrieve, rerank and build the prompt. Returns (docs, prompt).
    Shared by ask() and ask_stream()."""


    # -----------------------------
    # RETRIEVAL
    # -----------------------------


    # Trace: records vector / BM25 / merged hits separately
    retriever_config = {
        "callbacks": [RetrieverHits(trace)]
    }


    with trace.stage("retrieve"):

        if document_ids:


            print(
                "Searching selected documents:",
                document_ids
            )


            vector = get_vector_retriever(
                document_ids
            )


            bm25 = get_bm25_retriever(
                document_ids
            )



            if bm25:


                selected_retriever = EnsembleRetriever(

                    retrievers=[

                        vector,

                        bm25

                    ],

                    weights=[

                        0.6,

                        0.4

                    ]

                )


            else:

                selected_retriever = vector



            docs = selected_retriever.invoke(
                question,
                config=retriever_config
            )



        else:


            docs = retriever.invoke(
                question,
                config=retriever_config
            )




    # -----------------------------
    # RERANK
    # -----------------------------

    with trace.stage("rerank"):

        docs = rerank_docs(

            question,

            docs

        )



    # -----------------------------
    # DEBUG
    # -----------------------------

    if debug:


        for i,doc in enumerate(docs):

            print(
                f"\n====== CHUNK {i} ======"
            )

            print(
                doc.metadata
            )

            print(
                doc.page_content[:300]
            )




    # -----------------------------
    # CONTEXT
    # -----------------------------

    with trace.span("build_prompt", "prompt", chunks=len(docs)):

        context="\n\n".join(

            [

f"""
Source: {doc.metadata.get('source')}
Page: {doc.metadata.get('page')}

Content:
{doc.page_content}
"""

            for doc in docs

            ]

        )



        # -----------------------------
        # PROMPT
        # -----------------------------

        prompt=f"""

You are ScholarRAG, an AI research assistant.

Rules:

1. Use only provided context.
2. Do not use outside knowledge.
3. If answer is not available say:
"I could not find this information in the provided documents."
4. Explain technically.
5. Mention paper and section.


Context:

{context}


Question:

{question}


Answer:

"""




    return docs, prompt
