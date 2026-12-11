"""Tests for streaming answers (N1): app/core/streaming.py and POST /chat/stream.
No models, no network: the LLM and the retrieve/rerank step are fakes.

    venv\\Scripts\\python -m pytest tests -q
"""

import json
import os
import sys
import tempfile
import types
from pathlib import Path

os.environ.setdefault("SCHOLARRAG_TRACES_DB", str(Path(tempfile.mkdtemp()) / "traces_stream.db"))

import pytest  # noqa: E402
import requests  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from langchain_core.documents import Document  # noqa: E402

from app.core import streaming  # noqa: E402
from app.core.tracing import STOPPED_TEXT, get_trace  # noqa: E402


# ---------- fakes ----------

class Chunk:
    def __init__(self, content, usage=None):
        self.content = content
        self.usage_metadata = usage


class FakeLLM:
    """Each call to stream() plays the next script: a list of text pieces,
    where an Exception in the list is raised at that point."""

    def __init__(self, *scripts):
        self.scripts = list(scripts)
        self.calls = 0

    def stream(self, prompt):
        script = self.scripts[self.calls]
        self.calls += 1
        for item in script:
            if isinstance(item, BaseException):
                raise item
            yield Chunk(item)


DOCS = [
    Document(page_content="LoRA adds low-rank matrices.", metadata={"paper_name": "lora.pdf", "section": "4 Method", "page": 3}),
    Document(page_content="Rank r is small.", metadata={"paper_name": "lora.pdf", "section": "7 Results", "page": 9}),
]


def fake_prepare(question, document_ids, trace):
    with trace.stage("retrieve"):
        pass
    return DOCS, f"PROMPT: {question}"


def run(llm, question="What is LoRA?"):
    return list(
        streaming.answer_stream(
            question, None, prepare=fake_prepare, llm=llm, model="fake-model", sleep=lambda s: None
        )
    )


# ---------- answer_stream ----------

def test_events_arrive_in_order_and_trace_is_saved():
    events = run(FakeLLM(["LoRA ", "freezes ", "the weights."]))

    assert [name for name, _ in events] == ["sources", "token", "token", "token", "done"]
    assert events[0][1]["sources"] == [
        {"paper": "lora.pdf", "section": "4 Method", "page": 3},
        {"paper": "lora.pdf", "section": "7 Results", "page": 9},
    ]
    assert "".join(d["text"] for n, d in events if n == "token") == "LoRA freezes the weights."

    saved = get_trace(events[-1][1]["trace_id"])
    assert saved["status"] == "ok"
    assert saved["answer"] == "LoRA freezes the weights."
    assert saved["prompt"] == "PROMPT: What is LoRA?"
    assert saved["model"] == "fake-model"
    assert "llm" in saved["timings"]
    llm_span = next(s for s in saved["spans"] if s["name"] == "ChatNVIDIA")
    assert llm_span["attrs"]["streaming"] is True
    assert llm_span["attrs"]["first_token_ms"] >= 0


def test_rate_limit_before_first_token_is_retried():
    llm = FakeLLM([RuntimeError("429 Too Many Requests")], ["Answer."])
    events = run(llm)

    assert llm.calls == 2
    assert [n for n, _ in events][-1] == "done"
    saved = get_trace(events[-1][1]["trace_id"])
    assert saved["llm_attempts"] == 2
    assert saved["llm_waits"] == [{"attempt": 1, "reason": "rate_limit", "wait_s": 5}]
    assert saved["answer"] == "Answer."


def test_error_after_first_token_is_not_retried():
    llm = FakeLLM(["Half an ", requests.exceptions.ConnectionError("Connection aborted")], ["never used"])
    events = run(llm)

    assert llm.calls == 1  # a retry would repeat text the user already saw
    assert [n for n, _ in events] == ["sources", "token", "error"]
    assert "Connection aborted" in events[-1][1]["message"]

    saved = get_trace(events[-1][1]["trace_id"])
    assert saved["status"] == "error"
    assert saved["answer"] == "Half an "  # the partial answer is kept


def test_other_errors_become_an_error_event():
    def broken_prepare(question, document_ids, trace):
        raise ValueError("Chroma is empty")

    events = list(streaming.answer_stream("q", None, prepare=broken_prepare, llm=FakeLLM(), model="m"))
    assert events == [("error", {"message": "Chroma is empty", "trace_id": events[0][1]["trace_id"]})]
    assert get_trace(events[0][1]["trace_id"])["error"] == "ValueError: Chroma is empty"


def test_stopping_early_saves_a_stopped_trace():
    gen = streaming.answer_stream(
        "q", None, prepare=fake_prepare, llm=FakeLLM(["one ", "two ", "three"]), model="m"
    )
    assert next(gen)[0] == "sources"
    assert next(gen) == ("token", {"text": "one "})
    gen.close()  # what the server does when the browser disconnects or presses Stop

    from app.core.tracing import list_traces

    saved = get_trace(list_traces(limit=1)[0]["id"])
    assert saved["status"] == "error"
    assert saved["error"] == STOPPED_TEXT
    assert saved["answer"] == "one "


def test_retry_reason():
    assert streaming.retry_reason(RuntimeError("[429] Too Many Requests")) == "rate_limit"
    assert streaming.retry_reason(ConnectionResetError()) == "connection"
    assert streaming.retry_reason(ValueError("bad prompt")) is None
    assert [streaming.backoff_seconds(a) for a in range(6)] == [5, 10, 20, 40, 60, 60]


# ---------- sse_from_thread ----------

def test_sse_runs_in_one_thread_and_stops_when_the_client_leaves():
    import asyncio
    import threading
    import time

    seen_threads = set()
    closed = threading.Event()

    def make_events():
        try:
            for i in range(1000):
                seen_threads.add(threading.get_ident())
                yield "token", {"text": str(i)}
                time.sleep(0.01)
        finally:
            closed.set()  # GeneratorExit reached the pipeline, so its trace gets saved

    async def read_two_then_leave():
        stream = streaming.sse_from_thread(make_events)
        first = [await stream.__anext__(), await stream.__anext__()]
        await stream.aclose()  # what Starlette does when the browser disconnects
        return first

    first = asyncio.run(read_two_then_leave())

    assert first[0] == 'event: token\ndata: {"text": "0"}\n\n'
    assert closed.wait(timeout=5)
    assert len(seen_threads) == 1 and threading.get_ident() not in seen_threads


# ---------- POST /chat/stream ----------

@pytest.fixture
def client(monkeypatch):
    """The chat router with a fake rag_pipeline, so no models are loaded."""
    llm = FakeLLM(["Low-rank ", "adapters."])

    def ask_stream(question, document_ids=None, trace_source="api"):
        yield from streaming.answer_stream(
            question, document_ids, prepare=fake_prepare, llm=llm, model="fake-model", source=trace_source
        )

    fake = types.ModuleType("app.core.rag_pipeline")
    fake.ask = lambda **kw: None
    fake.ask_stream = ask_stream
    monkeypatch.setitem(sys.modules, "app.core.rag_pipeline", fake)
    monkeypatch.delitem(sys.modules, "app.api.routes.chat", raising=False)

    from app.api.routes import chat

    app = FastAPI()
    app.include_router(chat.router)
    return TestClient(app)


def parse_sse(body: str):
    events = []
    for block in body.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.splitlines())
        events.append((lines["event"], json.loads(lines["data"])))
    return events


def test_chat_stream_endpoint(client):
    res = client.post("/chat/stream", json={"question": "What is LoRA?", "document_ids": None})

    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    assert res.headers["cache-control"] == "no-cache"

    events = parse_sse(res.text)
    assert [n for n, _ in events] == ["sources", "token", "token", "done"]
    saved = get_trace(events[-1][1]["trace_id"])
    assert saved["source"] == "api"
    assert saved["answer"] == "Low-rank adapters."


def test_chat_stream_validates_the_request(client):
    assert client.post("/chat/stream", json={}).status_code == 422
