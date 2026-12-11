"""Streaming answers (N1): the pieces of /chat/stream that need no models.

``answer_stream`` runs one question and yields events as they happen:

    ("sources", {"sources": [...]})   after rerank, before the LLM starts
    ("token",   {"text": "..."})      each piece of the answer
    ("done",    {"trace_id": ...})    the answer is complete
    ("error",   {"message": ..., "trace_id": ...})

``sse_from_thread`` turns those events into a server-sent-events body. The whole
pipeline runs in ONE background thread: the trace lives in a contextvar, and
Starlette would otherwise run each step of a sync generator in a different
thread, losing the trace between steps.

The model-loading parts (retrieval, rerank, the ChatNVIDIA client) stay in
rag_pipeline.py and are passed in, so this module can be tested on its own.
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
from typing import Any, AsyncIterator, Callable, Iterator

import requests
from urllib3.exceptions import ProtocolError

from app.core.tracing import AnyTrace, start_trace

log = logging.getLogger("scholarRag.streaming")

Event = tuple[str, dict]


# ============================================================
# RETRIES (shared with invoke_with_retry)
# ============================================================

def retry_reason(error: BaseException) -> str | None:
    """"rate_limit" or "connection" if the LLM call is worth retrying, else None."""
    text = str(error)
    if "429" in text or "Too Many Requests" in text:
        return "rate_limit"
    if (
        isinstance(error, (requests.exceptions.ConnectionError, ConnectionResetError, ProtocolError))
        or "Connection aborted" in text
    ):
        return "connection"
    return None


def backoff_seconds(attempt: int) -> int:
    """5s, 10s, 20s, 40s, then 60s (attempt counts from 0)."""
    return min(5 * (2 ** attempt), 60)


def source_of(doc: Any) -> dict:
    meta = getattr(doc, "metadata", {}) or {}
    return {"paper": meta.get("paper_name"), "section": meta.get("section"), "page": meta.get("page")}


def _chunk_text(chunk: Any) -> str:
    content = getattr(chunk, "content", chunk)
    if isinstance(content, str):
        return content
    if isinstance(content, list):  # some providers send a list of content blocks
        return "".join(p.get("text", "") if isinstance(p, dict) else str(p) for p in content)
    return str(content or "")


# ============================================================
# LLM STREAM WITH RETRY
# ============================================================

def stream_llm(
    llm: Any,
    prompt: str,
    trace: AnyTrace,
    model: str | None = None,
    max_retries: int = 6,
    sleep: Callable[[float], None] = time.sleep,
) -> Iterator[str]:
    """Yield the answer text piece by piece.

    A rate-limit or connection error is retried only BEFORE the first piece:
    after that, the user has already seen part of the answer and a retry would
    repeat it, so the error is raised instead.
    """
    for attempt in range(max_retries):
        trace.record_llm_attempt(attempt + 1)
        sent_any = False
        try:
            with trace.span("ChatNVIDIA", "llm", attempt=attempt + 1, model=model, streaming=True) as span:
                started = time.perf_counter()
                for chunk in llm.stream(prompt):
                    usage = getattr(chunk, "usage_metadata", None)
                    if usage:
                        span["attrs"]["tokens_in"] = usage.get("input_tokens")
                        span["attrs"]["tokens_out"] = usage.get("output_tokens")
                    text = _chunk_text(chunk)
                    if not text:
                        continue
                    if not sent_any:
                        sent_any = True
                        span["attrs"]["first_token_ms"] = round((time.perf_counter() - started) * 1000, 1)
                    yield text
            return
        except Exception as e:
            reason = retry_reason(e)
            if sent_any or reason is None:
                raise
            wait = backoff_seconds(attempt)
            log.warning("LLM %s before the first token, waiting %ss", reason, wait)
            trace.record_llm_wait(attempt + 1, reason, wait)
            with trace.span("backoff", "wait", reason=reason, wait_s=wait, after_attempt=attempt + 1):
                sleep(wait)
    raise RuntimeError("NVIDIA failed")


# ============================================================
# ONE QUESTION AS A STREAM OF EVENTS
# ============================================================

def answer_stream(
    question: str,
    document_ids: list[str] | None,
    *,
    prepare: Callable[[str, list[str] | None, AnyTrace], tuple[list, str]],
    llm: Any,
    model: str | None,
    source: str = "api",
    on_trace_start: Callable[[AnyTrace], None] | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> Iterator[Event]:
    """Answer one question as events. Never raises an ordinary error: it becomes
    an "error" event, and the trace is saved either way (with the partial answer
    if the stream stops early)."""
    trace: AnyTrace | None = None
    try:
        with start_trace(question, document_ids, source=source) as trace:
            if on_trace_start:
                on_trace_start(trace)

            docs, prompt = prepare(question, document_ids, trace)
            yield "sources", {"sources": [source_of(d) for d in docs]}

            trace.model = model
            trace.prompt = prompt
            parts: list[str] = []
            try:
                with trace.stage("llm"):
                    for text in stream_llm(llm, prompt, trace, model=model, sleep=sleep):
                        parts.append(text)
                        yield "token", {"text": text}
            finally:
                trace.answer = "".join(parts)

        yield "done", {"trace_id": trace.id}

    except GeneratorExit:  # the client went away; start_trace has saved the trace
        raise
    except Exception as e:
        log.warning("Streaming answer failed: %s", e)
        yield "error", {"message": str(e), "trace_id": getattr(trace, "id", None)}


# ============================================================
# SERVER-SENT EVENTS FROM A BACKGROUND THREAD
# ============================================================

def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


_END = object()


async def sse_from_thread(make_events: Callable[[], Iterator[Event]]) -> AsyncIterator[str]:
    """Run ``make_events()`` in one background thread and yield its events as SSE.

    If the client disconnects, the thread is told to stop at the next event and
    closes the generator, so the trace is still saved (marked as stopped).
    """
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()
    stop = threading.Event()

    def put(item: Any) -> None:
        try:
            loop.call_soon_threadsafe(queue.put_nowait, item)
        except RuntimeError:  # the event loop has closed
            stop.set()

    def produce() -> None:
        events = make_events()
        try:
            for event, data in events:
                if stop.is_set():
                    break
                put(sse(event, data))
        except Exception as e:  # answer_stream turns errors into events; this is a last resort
            log.exception("Stream producer failed")
            put(sse("error", {"message": str(e), "trace_id": None}))
        finally:
            events.close()
            put(_END)

    threading.Thread(target=produce, name="scholarrag-stream", daemon=True).start()

    try:
        while True:
            item = await queue.get()
            if item is _END:
                break
            yield item
    finally:
        stop.set()
