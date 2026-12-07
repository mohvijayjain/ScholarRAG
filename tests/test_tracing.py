"""Tests for app/core/tracing.py. No models, no network: run with
    venv\\Scripts\\python -m pytest tests -q
"""

import os
import tempfile
from pathlib import Path

# Point tracing at a throwaway database BEFORE importing it.
_TMP = Path(tempfile.mkdtemp()) / "traces_test.db"
os.environ["SCHOLARRAG_TRACES_DB"] = str(_TMP)

import pytest  # noqa: E402
from langchain_classic.retrievers import EnsembleRetriever  # noqa: E402
from langchain_community.retrievers import BM25Retriever  # noqa: E402
from langchain_core.documents import Document  # noqa: E402

from app.core import tracing  # noqa: E402
from app.core.tracing import (  # noqa: E402
    NULL_TRACE,
    RetrieverHits,
    current_trace,
    get_trace,
    list_traces,
    start_trace,
)


def _doc(text, paper="p.pdf", page=1, section="1 Intro"):
    return Document(
        page_content=text,
        metadata={"paper_name": paper, "page": page, "section": section, "document_id": "d1"},
    )


@pytest.fixture(autouse=True)
def _clean_db(monkeypatch):
    monkeypatch.delenv("SCHOLARRAG_TRACING", raising=False)
    monkeypatch.delenv("LANGSMITH_TRACING", raising=False)
    monkeypatch.delenv("LANGCHAIN_TRACING_V2", raising=False)
    session = tracing.SessionLocal()
    session.query(tracing.QueryTrace).delete()
    session.commit()
    session.close()


def test_successful_trace_is_saved_with_stages_and_rerank():
    with start_trace("What is LoRA?", ["d1"], source="api") as t:
        assert current_trace() is t
        with t.stage("rerank"):
            t.record_rerank([(0.9, _doc("best")), (0.1, _doc("worst"))], top_k=1)
        t.model = "test-model"
        t.prompt = "prompt text"
        t.answer = "answer text"
        t.record_llm_attempt(1)

    assert current_trace() is NULL_TRACE  # reset after the block

    saved = get_trace(t.id)
    assert saved["status"] == "ok"
    assert saved["source"] == "api"
    assert saved["document_ids"] == ["d1"]
    assert saved["answer"] == "answer text"
    assert "rerank" in saved["timings"] and saved["total_ms"] >= 0
    assert [r["kept"] for r in saved["rerank"]] == [True, False]
    assert saved["rerank"][0]["score"] == 0.9
    assert saved["chunks_kept"] == 1
    assert saved["llm_attempts"] == 1


def test_failed_question_is_saved_and_error_still_raised():
    with pytest.raises(RuntimeError, match="NVIDIA failed"):
        with start_trace("boom?") as t:
            t.record_llm_wait(1, "rate_limit", 5)
            raise RuntimeError("NVIDIA failed")

    saved = get_trace(t.id)
    assert saved["status"] == "error"
    assert saved["error"] == "RuntimeError: NVIDIA failed"
    assert saved["llm_waits"] == [{"attempt": 1, "reason": "rate_limit", "wait_s": 5}]


def test_no_active_trace_is_a_safe_no_op():
    t = current_trace()
    assert t is NULL_TRACE and t.id is None
    t.prompt = "ignored"
    with t.stage("retrieve"):
        pass
    t.record_rerank([(1.0, _doc("x"))], top_k=1)
    assert not hasattr(t, "prompt")
    assert list_traces() == []


def test_tracing_can_be_switched_off(monkeypatch):
    monkeypatch.setenv("SCHOLARRAG_TRACING", "false")
    with start_trace("off?") as t:
        assert t is NULL_TRACE
    assert list_traces() == []


def test_callback_separates_vector_and_bm25_hits():
    # 4 docs so "lora" has a positive IDF (with 2 docs BM25 scores every doc 0)
    docs = [
        _doc("lora low rank adaptation", "lora.pdf"),
        _doc("bert masked language model", "bert.pdf"),
        _doc("dense passage retrieval", "dpr.pdf"),
        _doc("attention is all you need", "transformer.pdf"),
    ]
    bm25 = BM25Retriever.from_documents(docs)
    bm25.k = 1
    # A second BM25 stands in for the vector retriever; it is renamed via the class map.
    other = BM25Retriever.from_documents(docs)
    other.k = 2
    ensemble = EnsembleRetriever(retrievers=[other, bm25], weights=[0.6, 0.4])

    with start_trace("lora?") as t:
        ensemble.invoke("lora", config={"callbacks": [RetrieverHits(t)]})

    saved = get_trace(t.id)
    assert set(saved["retrieval"]) == {"bm25", "merged"}  # both BM25 runs share a key
    assert saved["retrieval"]["bm25"][0]["paper"] == "lora.pdf"
    assert saved["retrieval"]["merged"][0]["paper"] == "lora.pdf"
    assert "snippet" in saved["retrieval"]["merged"][0]


def test_retriever_names_map_to_keys():
    hits = RetrieverHits(NULL_TRACE)
    for name, key in [("VectorStoreRetriever", "vector"), ("BM25Retriever", "bm25"), ("EnsembleRetriever", "merged")]:
        hits.on_retriever_start(None, "q", run_id=name, name=name)
        assert hits._names[name] == key


def test_old_traces_are_pruned(monkeypatch):
    monkeypatch.setenv("SCHOLARRAG_TRACES_KEEP", "3")
    ids = []
    for i in range(5):
        with start_trace(f"q{i}") as t:
            pass
        ids.append(t.id)
    remaining = [row["id"] for row in list_traces()]
    assert remaining == list(reversed(ids[-3:]))  # newest first


def test_langsmith_off_leaves_no_run_link():
    with start_trace("ls?") as t:
        tracing.attach_langsmith_run(t)
    saved = get_trace(t.id)
    assert saved["langsmith_run_id"] is None and saved["langsmith_url"] is None


def test_get_unknown_trace_returns_none():
    assert get_trace("does-not-exist") is None


# ---------------- spans (per-step timeline) ----------------

def _four_docs():
    return [
        _doc("lora low rank adaptation", "lora.pdf"),
        _doc("bert masked language model", "bert.pdf"),
        _doc("dense passage retrieval", "dpr.pdf"),
        _doc("attention is all you need", "transformer.pdf"),
    ]


def test_every_step_is_a_span_nested_on_one_clock():
    docs = _four_docs()
    ensemble = EnsembleRetriever(
        retrievers=[BM25Retriever.from_documents(docs), BM25Retriever.from_documents(docs)],
        weights=[0.6, 0.4],
    )
    with start_trace("lora?") as t:
        with t.stage("retrieve"):
            ensemble.invoke("lora", config={"callbacks": [RetrieverHits(t)]})
        with t.stage("rerank"):
            pass
        prompt_span = t.open_span("build_prompt", "prompt")
        t.close_span(prompt_span)
        with t.stage("llm"):
            with t.span("ChatNVIDIA", "llm", attempt=1):
                pass

    spans = get_trace(t.id)["spans"]
    by_name = {}
    for s in spans:
        by_name.setdefault(s["name"], []).append(s)

    root = spans[0]
    assert root["id"] == "root" and root["parent"] is None and root["start_ms"] == 0
    retrieve = by_name["retrieve"][0]
    ensemble_span = by_name["EnsembleRetriever"][0]
    assert retrieve["parent"] == "root" and retrieve["kind"] == "retriever"
    assert ensemble_span["parent"] == retrieve["id"]
    assert [s["parent"] for s in by_name["BM25Retriever"]] == [ensemble_span["id"]] * 2
    assert ensemble_span["attrs"]["key"] == "merged" and ensemble_span["attrs"]["hits"] >= 1
    assert by_name["build_prompt"][0]["parent"] == "root"
    assert by_name["ChatNVIDIA"][0]["parent"] == by_name["llm"][0]["id"]
    assert by_name["ChatNVIDIA"][0]["attrs"] == {"attempt": 1}
    for s in spans:
        assert 0 <= s["start_ms"] <= s["end_ms"] <= root["end_ms"]
        assert s["status"] == "ok"
    # stages run one after another
    assert retrieve["end_ms"] <= by_name["rerank"][0]["start_ms"] <= by_name["llm"][0]["start_ms"]


def test_failed_step_span_keeps_its_error_and_the_root_is_marked_failed():
    with pytest.raises(RuntimeError):
        with start_trace("boom?") as t:
            with t.stage("llm"):
                with t.span("ChatNVIDIA", "llm", attempt=1):
                    raise RuntimeError("429 Too Many Requests")

    spans = {s["name"]: s for s in get_trace(t.id)["spans"]}
    assert spans["ChatNVIDIA"]["status"] == "error"
    assert spans["ChatNVIDIA"]["error"] == "RuntimeError: 429 Too Many Requests"
    assert spans["llm"]["status"] == "error"
    assert spans["ScholarRAG ask"]["status"] == "error"
    assert spans["ScholarRAG ask"]["error"] == "RuntimeError: 429 Too Many Requests"


def test_null_trace_spans_are_no_ops():
    t = current_trace()
    with t.span("x", "llm") as s:
        s["attrs"]["tokens_in"] = 5
    t.close_span(t.open_span("build_prompt", "prompt"))
    assert list_traces() == []


def test_old_traces_db_gets_the_spans_column(tmp_path):
    from sqlalchemy import create_engine, inspect, text

    old = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with old.begin() as conn:
        conn.execute(text("CREATE TABLE query_traces (id VARCHAR PRIMARY KEY, question TEXT)"))
        conn.execute(text("INSERT INTO query_traces (id, question) VALUES ('a', 'kept?')"))
    tracing._migrate(old)
    tracing._migrate(old)  # running twice is fine
    assert "spans" in {c["name"] for c in inspect(old).get_columns("query_traces")}
    with old.connect() as conn:
        assert conn.execute(text("SELECT question FROM query_traces")).scalar() == "kept?"


# ---------------- list filters and sorting ----------------

def _make(question, total_ms, status="ok", days_ago=0):
    from datetime import datetime, timedelta

    with start_trace(question) as t:
        pass
    session = tracing.SessionLocal()
    row = session.get(tracing.QueryTrace, t.id)
    row.total_ms = total_ms
    row.status = status
    row.created_at = datetime.now() - timedelta(days=days_ago, minutes=total_ms / 1000)
    session.commit()
    session.close()
    return t.id


def test_list_sorts_by_time_taken_and_date():
    _make("medium", 5000)
    _make("slow", 30000)
    _make("fast", 1000)
    names = lambda **kw: [r["question"] for r in list_traces(**kw)]  # noqa: E731
    assert names(sort="slowest") == ["slow", "medium", "fast"]
    assert names(sort="fastest") == ["fast", "medium", "slow"]
    assert names(sort="newest") == ["fast", "medium", "slow"]
    assert names(sort="oldest") == ["slow", "medium", "fast"]


def test_list_filters_by_status_days_and_text():
    _make("What is LoRA?", 2000)
    _make("LoRA failed", 3000, status="error")
    _make("Old BERT question", 4000, days_ago=40)
    names = lambda **kw: sorted(r["question"] for r in list_traces(**kw))  # noqa: E731
    assert names(status="error") == ["LoRA failed"]
    assert names(days=7) == ["LoRA failed", "What is LoRA?"]
    assert names(q="lora") == ["LoRA failed", "What is LoRA?"]  # case-insensitive
    assert names(q="100%") == []  # wildcards are matched literally
    assert tracing.count_traces(days=30) == 2
    assert tracing.count_traces() == 3
