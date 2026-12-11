"""One shared BM25 keyword index, kept in memory (Q4).

Built once at startup from the chunks already loaded from Chroma, and extended
when a paper is uploaded, so keyword search never re-reads Chroma per question.

- preload(docs):   startup, all chunks
- add(chunks):     after an upload, only the new paper's chunks
- search(...):     score every chunk, keep the selected papers, return the top k
- retriever(...):  the same search as a LangChain retriever, for EnsembleRetriever

BM25 word weights (IDF) depend on the whole collection, so add() re-fits the
index on the cached chunks; it does not re-read Chroma.
"""

import threading
from typing import List, Optional

import numpy as np
from langchain_community.retrievers import BM25Retriever
from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.documents import Document
from langchain_core.retrievers import BaseRetriever

_lock = threading.Lock()

# (chunks, fitted BM25Retriever or None). Replaced as one tuple, so a search
# running during an upload sees either the old index or the new one, never half.
_state: tuple = ([], None)


def _fit(docs: List[Document]):
    return BM25Retriever.from_documents(docs) if docs else None


def preload(docs: List[Document]) -> None:
    """Build the index from every chunk. Called once at startup."""
    global _state
    docs = list(docs)
    with _lock:
        _state = (docs, _fit(docs))
    print("BM25 index chunks:", len(docs))


def add(chunks: List[Document]) -> None:
    """Add a newly uploaded paper's chunks and re-fit."""
    global _state
    if not chunks:
        return
    with _lock:
        docs = _state[0] + list(chunks)
        _state = (docs, _fit(docs))
    print("BM25 index chunks:", len(docs))


def size() -> int:
    return len(_state[0])


def is_empty() -> bool:
    return _state[1] is None


def search(question: str, document_ids: Optional[List[str]] = None, k: int = 10) -> List[Document]:
    """Top-k chunks for the question, limited to document_ids when given."""
    docs, bm25 = _state
    if bm25 is None:
        return []
    scores = np.asarray(bm25.vectorizer.get_scores(bm25.preprocess_func(question)))
    if document_ids:
        wanted = set(document_ids)
        candidates = np.array(
            [i for i, d in enumerate(docs) if d.metadata.get("document_id") in wanted],
            dtype=int,
        )
    else:
        candidates = np.arange(len(docs))
    if candidates.size == 0:
        return []
    # Same order as BM25Retriever.invoke (argsort, highest score first).
    best = candidates[np.argsort(scores[candidates])[::-1][:k]]
    return [docs[i] for i in best]


class SharedBM25Retriever(BaseRetriever):
    """search() as a retriever. Named "BM25Retriever" so traces label it bm25."""

    name: Optional[str] = "BM25Retriever"
    document_ids: Optional[List[str]] = None
    k: int = 10

    def _get_relevant_documents(
        self, query: str, *, run_manager: CallbackManagerForRetrieverRun
    ) -> List[Document]:
        return search(query, self.document_ids, self.k)


def retriever(document_ids: Optional[List[str]] = None, k: int = 10) -> SharedBM25Retriever:
    return SharedBM25Retriever(document_ids=list(document_ids) if document_ids else None, k=k)
