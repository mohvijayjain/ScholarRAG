"""Per-question tracing for ScholarRAG.

E5 (always available, local): every call to ``rag_pipeline.ask()`` saves one row
to ``database/traces.db`` with the question, vector and BM25 hits, rerank scores,
the prompt, the answer, time per stage, LLM retries and any error. A row is
saved even when the request fails.

Every step is also saved as a *span* (name, kind, parent, start and end in ms
from the moment the question arrived), so the Traces page can draw the full
lifecycle on one time axis: retrieve > EnsembleRetriever > vector / BM25,
rerank, build_prompt, llm_with_retry > each ChatNVIDIA attempt and backoff.

E6 (optional): when ``LANGSMITH_TRACING=true`` (plus ``LANGSMITH_API_KEY``) is
set in ``.env``, the same run is also sent to LangSmith through ``@traceable``,
and the LangSmith run ID and URL are stored on the local trace row.

Settings (all optional, in ``.env``):
    SCHOLARRAG_TRACING=false        switch local tracing off (default: on)
    SCHOLARRAG_TRACES_DB=<path>     where to store traces (default: database/traces.db)
    SCHOLARRAG_TRACES_KEEP=1000     keep only the newest N traces
"""

from __future__ import annotations

import contextvars
import json
import logging
import os
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Generator

from langchain_core.callbacks import BaseCallbackHandler
# ye BaseCallbackHandler hum timing note karne ke liye hai retriever, generation, reranker sab ke liye per jo bhi langchain se hai
from sqlalchemy import Column, DateTime, Float, Integer, String, Text, create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

log = logging.getLogger("scholarRag.tracing")


# ============================================================
# STORAGE (separate SQLite file, not documents.db)
# ============================================================

BASE_DIR = Path(__file__).resolve().parents[2]

TRACES_DB_PATH = Path(
    os.getenv("SCHOLARRAG_TRACES_DB", str(BASE_DIR / "database" / "traces.db"))
)
TRACES_DB_PATH.parent.mkdir(parents=True, exist_ok=True)

engine = create_engine(f"sqlite:///{TRACES_DB_PATH}")
SessionLocal = sessionmaker(bind=engine)
Base = declarative_base()

SNIPPET_CHARS = 300
ERROR_CHARS = 500


class QueryTrace(Base):
    __tablename__ = "query_traces"

    id = Column(String, primary_key=True)
    created_at = Column(DateTime, index=True)
    source = Column(String)            # "api" or "script"
    status = Column(String)            # "ok" or "error"
    question = Column(Text)
    document_ids = Column(Text)        # JSON list or null
    model = Column(String)
    total_ms = Column(Float)
    timings = Column(Text)             # JSON {"retrieve": ms, "rerank": ms, "build_prompt": ms, "llm": ms}
    retrieval = Column(Text)           # JSON {"vector": [...], "bm25": [...], "merged": [...]}
    rerank = Column(Text)              # JSON [{score, kept, paper, section, page, snippet}]
    prompt = Column(Text)
    answer = Column(Text)
    llm_attempts = Column(Integer)
    llm_waits = Column(Text)           # JSON [{attempt, reason, wait_s}]
    error = Column(Text)
    langsmith_run_id = Column(String)
    langsmith_url = Column(Text)
    spans = Column(Text)               # JSON [{id, parent, name, kind, start_ms, end_ms, status, error, attrs}]


Base.metadata.create_all(engine)


def _migrate(db_engine=None) -> None:
    """Add columns introduced after a traces.db was first created (keeps old traces)."""
    db_engine = db_engine or engine
    try:
        columns = {c["name"] for c in inspect(db_engine).get_columns("query_traces")}
        if "spans" not in columns:
            with db_engine.begin() as conn:
                conn.execute(text("ALTER TABLE query_traces ADD COLUMN spans TEXT"))
    except Exception as e:
        log.warning("Could not upgrade traces.db: %s", e)


_migrate()


def tracing_enabled() -> bool:
    return os.getenv("SCHOLARRAG_TRACING", "true").strip().lower() not in {"0", "false", "no", "off"}


def langsmith_enabled() -> bool:
    flag = os.getenv("LANGSMITH_TRACING") or os.getenv("LANGCHAIN_TRACING_V2") or ""
    return flag.strip().lower() == "true"


def doc_summary(doc: Any) -> dict:
    """The parts of a retrieved chunk worth keeping in a trace."""
    meta = getattr(doc, "metadata", {}) or {}
    return {
        "paper": meta.get("paper_name"),
        "section": meta.get("section"),
        "page": meta.get("page"),
        "document_id": meta.get("document_id"),
        "snippet": (getattr(doc, "page_content", "") or "")[:SNIPPET_CHARS],
    }


# A streamed answer (/chat/stream) is closed this way when the user stops it or leaves.
STOPPED_TEXT = "Stopped: the client disconnected before the answer finished"


def _error_text(error: BaseException) -> str:
    if isinstance(error, GeneratorExit):
        return STOPPED_TEXT
    return f"{type(error).__name__}: {error}"[:ERROR_CHARS]


# ============================================================
# TRACE OBJECT
# ============================================================

# Kind of span opened by each pipeline stage (used for colours in the UI).
_STAGE_KINDS = {"retrieve": "retriever", "rerank": "reranker", "build_prompt": "prompt", "llm": "llm"}


class Trace:
    """Collects everything about one question while it is being answered."""

    def __init__(self, question: str, document_ids: list[str] | None, source: str):
        self.id = str(uuid.uuid4())
        self.created_at = datetime.now()
        self.source = source
        self.status = "ok"
        self.question = question
        self.document_ids = document_ids
        self.model: str | None = None
        self.timings: dict[str, float] = {}
        self.retrieval: dict[str, list[dict]] = {}
        self.rerank: list[dict] = []
        self.prompt: str | None = None
        self.answer: str | None = None
        self.llm_attempts = 0
        self.llm_waits: list[dict] = []
        self.error: str | None = None
        self.langsmith_run_id: str | None = None
        self.langsmith_url: str | None = None
        self.spans: list[dict] = []
        self._open: list[str] = []      # ids of the spans currently running, innermost last
        self._t0 = time.perf_counter()
        self.total_ms: float | None = None

    # ---------- spans: one per step, on a shared clock ----------

    def _now_ms(self) -> float:
        return round((time.perf_counter() - self._t0) * 1000, 1)

    def open_span(self, name: str, kind: str, parent: str | None = None, **attrs: Any) -> dict:
        """Start a step. Its parent is ``parent``, else the innermost running span, else the root."""
        span = {
            "id": f"s{len(self.spans) + 1}",
            "parent": parent or (self._open[-1] if self._open else "root"),
            "name": name,
            "kind": kind,
            "start_ms": self._now_ms(),
            "end_ms": None,
            "status": "ok",
            "error": None,
            "attrs": attrs,
        }
        self.spans.append(span)
        return span

    def close_span(self, span: dict, error: BaseException | None = None) -> None:
        span["end_ms"] = self._now_ms()
        if error is not None:
            span["status"] = "error"
            span["error"] = _error_text(error)

    @contextmanager
    def span(self, name: str, kind: str, **attrs: Any) -> Generator[dict, None, None]:
        """Time one step; steps opened inside it become its children."""
        s = self.open_span(name, kind, **attrs)
        self._open.append(s["id"])
        try:
            yield s
        except BaseException as e:
            self.close_span(s, e)
            raise
        else:
            self.close_span(s)
        finally:
            self._open.pop()

    @contextmanager
    def stage(self, name: str) -> Generator[None, None, None]:
        """Time a pipeline stage: ``with trace.stage("rerank"): ...``"""
        t = time.perf_counter()
        try:
            with self.span(name, _STAGE_KINDS.get(name, "chain")):
                yield
        finally:
            self.timings[name] = round((time.perf_counter() - t) * 1000, 1)

    def all_spans(self) -> list[dict]:
        """The root span (the whole question) followed by every step."""
        end = self.total_ms if self.total_ms is not None else self._now_ms()
        for s in self.spans:  # a step still open when the question failed ends with it
            if s["end_ms"] is None:
                s["end_ms"] = end
        root = {
            "id": "root",
            "parent": None,
            "name": "ScholarRAG ask",
            "kind": "chain",
            "start_ms": 0.0,
            "end_ms": end,
            "status": self.status,
            "error": self.error,
            "attrs": {"source": self.source},
        }
        return [root, *self.spans]

    # ---------- other records ----------

    def record_rerank(self, ranked: list[tuple[Any, Any]], top_k: int) -> None:
        """``ranked`` is [(score, doc), ...] sorted best first."""
        self.rerank = [
            {"rank": i + 1, "score": round(float(score), 4), "kept": i < top_k, **doc_summary(doc)}
            for i, (score, doc) in enumerate(ranked)
        ]

    def record_llm_attempt(self, attempt: int) -> None:
        self.llm_attempts = attempt

    def record_llm_wait(self, attempt: int, reason: str, wait_s: float) -> None:
        self.llm_waits.append({"attempt": attempt, "reason": reason, "wait_s": wait_s})

# to_row = Python object → database row, converting lists and dicts to JSON text along the way. _loads = database row → Python data when you read it back.
    def to_row(self) -> QueryTrace:
        dumps = lambda v: json.dumps(v, default=str)  # noqa: E731
        return QueryTrace(
            id=self.id,
            created_at=self.created_at,
            source=self.source,
            status=self.status,
            question=self.question,
            document_ids=dumps(self.document_ids),
            model=self.model,
            total_ms=self.total_ms,
            timings=dumps(self.timings),
            retrieval=dumps(self.retrieval),
            rerank=dumps(self.rerank),
            prompt=self.prompt,
            answer=self.answer,
            llm_attempts=self.llm_attempts,
            llm_waits=dumps(self.llm_waits),
            error=self.error,
            langsmith_run_id=self.langsmith_run_id,
            langsmith_url=self.langsmith_url,
            spans=dumps(self.all_spans()),
        )


class _NullTrace:
    """Used when tracing is off or no trace is active: every call is a no-op,
    and assignments such as ``trace.prompt = ...`` are ignored."""

    id = None

    def __setattr__(self, name: str, value: Any) -> None:
        pass

    @contextmanager
    def stage(self, name: str):
        yield

    @contextmanager
    def span(self, name: str, kind: str, **attrs: Any):
        yield {"attrs": {}}

    def open_span(self, name: str, kind: str, parent: str | None = None, **attrs: Any) -> dict:
        return {"attrs": {}}

    def close_span(self, span: dict, error: BaseException | None = None) -> None:
        pass

    def record_rerank(self, ranked, top_k) -> None:
        pass

    def record_llm_attempt(self, attempt) -> None:
        pass

    def record_llm_wait(self, attempt, reason, wait_s) -> None:
        pass


NULL_TRACE = _NullTrace()

AnyTrace = Trace | _NullTrace

_current: contextvars.ContextVar[Trace | None] = contextvars.ContextVar(
    "scholarrag_trace", default=None
)


def current_trace() -> AnyTrace:
    """The trace of the question being answered, or a no-op trace."""
    return _current.get() or NULL_TRACE


@contextmanager
def start_trace(
    question: str, document_ids: list[str] | None = None, source: str = "script"
) -> Generator[AnyTrace, None, None]:
    """Open a trace for one question; it is saved when the block ends, even on error."""
    if not tracing_enabled():
        yield NULL_TRACE
        return

    trace = Trace(question, document_ids, source)
    token = _current.set(trace)
    try:
        yield trace
    except BaseException as e:
        trace.status = "error"
        trace.error = STOPPED_TEXT if isinstance(e, GeneratorExit) else f"{type(e).__name__}: {e}"
        raise
    finally:
        trace.total_ms = round((time.perf_counter() - trace._t0) * 1000, 1)
        _current.reset(token)
        save_trace(trace)


# ============================================================
# RETRIEVER CALLBACK: vector vs BM25 hits, and a span per retriever
# ============================================================

# LangChain passes serialized=None for retrievers; the class name arrives in `name`.
_RETRIEVER_KEYS = {
    "VectorStoreRetriever": "vector",
    "BM25Retriever": "bm25",
    "EnsembleRetriever": "merged",
}


class RetrieverHits(BaseCallbackHandler):
    """Pass as ``config={"callbacks": [RetrieverHits(trace)]}`` to ``retriever.invoke``."""

    def __init__(self, trace: AnyTrace):
        self.trace = trace
        self._names: dict[Any, str] = {}
        self._spans: dict[Any, dict] = {}

    def on_retriever_start(self, serialized, query, *, run_id, parent_run_id=None, **kwargs):
        name = kwargs.get("name") or ((serialized or {}).get("id") or ["retriever"])[-1]
        key = _RETRIEVER_KEYS.get(name, name)
        self._names[run_id] = key
        # EnsembleRetriever runs the vector and BM25 retrievers as its children.
        parent = self._spans.get(parent_run_id, {}).get("id")
        self._spans[run_id] = self.trace.open_span(name, "retriever", parent=parent, key=key)

    def on_retriever_end(self, documents, *, run_id, **kwargs):
        key = self._names.pop(run_id, "retriever")
        span = self._spans.pop(run_id, None)
        if span is not None:
            span["attrs"]["hits"] = len(documents)
            self.trace.close_span(span)
        if isinstance(self.trace, Trace):
            self.trace.retrieval[key] = [doc_summary(d) for d in documents]

    def on_retriever_error(self, error, *, run_id, **kwargs):
        self._names.pop(run_id, None)
        span = self._spans.pop(run_id, None)
        if span is not None:
            self.trace.close_span(span, error)


# ============================================================
# LANGSMITH LINK (E6)
# ============================================================

def attach_langsmith_run(trace: AnyTrace) -> None:
    """Call inside a @traceable function: store the LangSmith run ID and URL."""
    if not isinstance(trace, Trace) or not langsmith_enabled():
        return
    try:
        from langsmith.run_helpers import get_current_run_tree

        run = get_current_run_tree()
        if run is None:
            return
        trace.langsmith_run_id = str(run.id)
        try:
            trace.langsmith_url = run.get_url()
        except Exception as e:  # needs a reachable LangSmith API; the ID is enough
            log.info("LangSmith URL unavailable: %s", e)
    except Exception as e:
        log.warning("Could not read LangSmith run: %s", e)


# ============================================================
# SAVE / READ
# ============================================================

def _keep_limit() -> int:
    try:
        return max(1, int(os.getenv("SCHOLARRAG_TRACES_KEEP", "1000")))
    except ValueError:
        return 1000


def save_trace(trace: AnyTrace) -> None:
    """Never raises: a tracing failure must not break answering."""
    if not isinstance(trace, Trace):
        return
    session = SessionLocal()
    try:
        session.add(trace.to_row())
        session.commit()

        keep = _keep_limit()
        stale = (
            session.query(QueryTrace.id)
            .order_by(QueryTrace.created_at.desc())
            .offset(keep)
            .all()
        )
        if stale:
            session.query(QueryTrace).filter(
                QueryTrace.id.in_([row.id for row in stale])
            ).delete(synchronize_session=False)
            session.commit()
    except Exception as e:
        session.rollback()
        log.warning("Could not save trace %s: %s", trace.id, e)
    finally:
        session.close()


def _loads(value: str | None, default: Any) -> Any:
    if not value:
        return default
    try:
        return json.loads(value)
    except ValueError:
        return default


def _summary(row: QueryTrace) -> dict:
    rerank = _loads(row.rerank, [])
    return {
        "id": row.id,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "source": row.source,
        "status": row.status,
        "question": row.question,
        "document_ids": _loads(row.document_ids, None),
        "model": row.model,
        "total_ms": row.total_ms,
        "timings": _loads(row.timings, {}),
        "chunks_kept": sum(1 for r in rerank if r.get("kept")),
        "llm_attempts": row.llm_attempts,
        "error": row.error,
        "langsmith_url": row.langsmith_url,
    }


SORTS = ("newest", "oldest", "slowest", "fastest")


def _filtered(session, status: str | None, days: int | None, q: str | None):
    query = session.query(QueryTrace)
    if status:
        query = query.filter(QueryTrace.status == status)
    if days:
        query = query.filter(QueryTrace.created_at >= datetime.now() - timedelta(days=days))
    if q:
        query = query.filter(QueryTrace.question.contains(q.strip(), autoescape=True))
    return query


def _ordered(query, sort: str):
    newest = QueryTrace.created_at.desc()
    no_time_last = QueryTrace.total_ms.is_(None)
    if sort == "oldest":
        return query.order_by(QueryTrace.created_at.asc())
    if sort == "slowest":
        return query.order_by(no_time_last, QueryTrace.total_ms.desc(), newest)
    if sort == "fastest":
        return query.order_by(no_time_last, QueryTrace.total_ms.asc(), newest)
    return query.order_by(newest)


def list_traces(
    limit: int = 50,
    *,
    sort: str = "newest",
    status: str | None = None,
    days: int | None = None,
    q: str | None = None,
) -> list[dict]:
    """Summaries, filtered by status / last N days / question text, sorted by
    newest, oldest, slowest (most time taken) or fastest (least time taken)."""
    session = SessionLocal()
    try:
        rows = _ordered(_filtered(session, status, days, q), sort).limit(limit).all()
        return [_summary(r) for r in rows]
    finally:
        session.close()


def count_traces(*, status: str | None = None, days: int | None = None, q: str | None = None) -> int:
    session = SessionLocal()
    try:
        return _filtered(session, status, days, q).count()
    finally:
        session.close()


def get_trace(trace_id: str) -> dict | None:
    session = SessionLocal()
    try:
        row = session.get(QueryTrace, trace_id)
        if row is None:
            return None
        return {
            **_summary(row),
            "retrieval": _loads(row.retrieval, {}),
            "rerank": _loads(row.rerank, []),
            "prompt": row.prompt,
            "answer": row.answer,
            "llm_waits": _loads(row.llm_waits, []),
            "langsmith_run_id": row.langsmith_run_id,
            "spans": _loads(row.spans, None),  # None for traces saved before spans existed
        }
    finally:
        session.close()
