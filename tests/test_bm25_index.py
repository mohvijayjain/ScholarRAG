"""Q4: the shared in-memory BM25 index (app/core/bm25_index.py). No models, no Chroma."""

import pytest
from langchain_community.retrievers import BM25Retriever
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.documents import Document

from app.core import bm25_index


def chunk(text, doc_id):
    return Document(page_content=text, metadata={"document_id": doc_id})


LORA = [
    chunk("LoRA freezes the pretrained weights and trains low rank matrices", "lora"),
    chunk("the rank r of the update matrices is small", "lora"),
]
DPR = [
    chunk("DPR trains a dense passage retriever with in-batch negatives", "dpr"),
    chunk("the question encoder and passage encoder are BERT models", "dpr"),
]
OTHER = [chunk(f"unrelated filler text number {i} about tables", "misc") for i in range(6)]


@pytest.fixture(autouse=True)
def fresh_index():
    bm25_index.preload([])
    yield
    bm25_index.preload([])


def test_empty_index_returns_nothing():
    assert bm25_index.is_empty()
    assert bm25_index.search("LoRA rank") == []
    assert bm25_index.retriever().invoke("LoRA rank") == []


def test_all_papers_matches_plain_bm25_retriever():
    docs = LORA + DPR + OTHER
    bm25_index.preload(docs)
    plain = BM25Retriever.from_documents(docs)
    plain.k = 3
    for q in ["low rank matrices", "dense passage retriever", "BERT encoder"]:
        assert bm25_index.search(q, k=3) == plain.invoke(q)


def test_filter_keeps_only_selected_papers():
    bm25_index.preload(LORA + DPR + OTHER)
    hits = bm25_index.search("retriever rank matrices", ["dpr"], k=10)
    assert hits and {d.metadata["document_id"] for d in hits} == {"dpr"}
    assert len(hits) == len(DPR)  # filter first, then top-k: all DPR chunks come back


def test_filter_on_unknown_paper_returns_nothing():
    bm25_index.preload(LORA)
    assert bm25_index.search("rank", ["missing"]) == []


def test_add_makes_new_paper_searchable_without_reload():
    bm25_index.preload(LORA + OTHER)
    assert all(d.metadata["document_id"] != "dpr" for d in bm25_index.search("dense passage", k=10))
    bm25_index.add(DPR)
    assert bm25_index.size() == len(LORA + OTHER + DPR)
    assert bm25_index.search("dense passage retriever", k=1)[0].metadata["document_id"] == "dpr"


def test_add_into_empty_index():
    bm25_index.add(LORA)
    assert not bm25_index.is_empty()
    assert bm25_index.search("low rank", k=1)[0] in LORA


def test_retriever_reports_bm25_name_to_traces():
    seen = []

    class Names(BaseCallbackHandler):
        def on_retriever_start(self, serialized, query, **kw):
            seen.append(kw.get("name"))

    bm25_index.preload(LORA + DPR)
    docs = bm25_index.retriever(["lora"], k=1).invoke("rank", config={"callbacks": [Names()]})
    assert seen == ["BM25Retriever"]  # tracing maps this name to the "bm25" key
    assert docs[0].metadata["document_id"] == "lora"
