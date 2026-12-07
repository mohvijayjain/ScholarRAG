"""Read the per-question traces saved by app/core/tracing.py."""

from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from app.core.tracing import count_traces, get_trace, list_traces


router = APIRouter()


@router.get("/traces")
def get_traces(
    limit: int = Query(50, ge=1, le=200),
    sort: Literal["newest", "oldest", "slowest", "fastest"] = "newest",
    status: Literal["ok", "error"] | None = None,
    days: int | None = Query(None, ge=1, le=365, description="Only the last N days"),
    q: str | None = Query(None, max_length=200, description="Text in the question"),
):
    """A summary row per question (timings, status, chunks kept), filtered and
    sorted: newest / oldest first, or slowest / fastest first."""
    filters = {"status": status, "days": days, "q": q or None}
    return {
        "traces": list_traces(limit=limit, sort=sort, **filters),
        "total": count_traces(**filters),
    }


@router.get("/traces/{trace_id}")
def get_trace_detail(trace_id: str):
    """Everything about one question: every step with its timing, hits, rerank
    scores, prompt, answer, retries."""
    trace = get_trace(trace_id)
    if trace is None:
        raise HTTPException(status_code=404, detail="Trace not found")
    return trace
