"""API tests for /traces. Uses only the traces router (no models are loaded)."""

import os
import tempfile
from pathlib import Path

os.environ.setdefault("SCHOLARRAG_TRACES_DB", str(Path(tempfile.mkdtemp()) / "traces_api.db"))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api.routes import traces  # noqa: E402
from app.core.tracing import start_trace  # noqa: E402

app = FastAPI()
app.include_router(traces.router)
client = TestClient(app)


def test_list_and_detail():
    with start_trace("What is DPR?", None, source="api") as t:
        t.answer = "Dense passage retrieval."
    res = client.get("/traces?limit=5")
    assert res.status_code == 200
    ids = [row["id"] for row in res.json()["traces"]]
    assert t.id in ids

    detail = client.get(f"/traces/{t.id}")
    assert detail.status_code == 200
    body = detail.json()
    assert body["question"] == "What is DPR?"
    assert body["answer"] == "Dense passage retrieval."
    assert body["status"] == "ok"
    for key in ("retrieval", "rerank", "prompt", "timings", "llm_waits", "langsmith_url"):
        assert key in body


def test_unknown_trace_is_404():
    res = client.get("/traces/nope")
    assert res.status_code == 404
    assert res.json() == {"detail": "Trace not found"}


def test_limit_is_validated():
    assert client.get("/traces?limit=0").status_code == 422
    assert client.get("/traces?limit=500").status_code == 422


def test_list_accepts_filters_and_returns_total():
    with start_trace("Filter me: what is BM25?", None, source="api"):
        pass
    res = client.get("/traces", params={"sort": "slowest", "status": "ok", "days": 7, "q": "filter me", "limit": 10})
    assert res.status_code == 200
    body = res.json()
    assert body["total"] >= 1
    assert all("filter me" in row["question"].lower() for row in body["traces"])


def test_bad_filters_are_rejected():
    assert client.get("/traces?sort=random").status_code == 422
    assert client.get("/traces?status=maybe").status_code == 422
    assert client.get("/traces?days=0").status_code == 422


def test_detail_includes_spans():
    with start_trace("Spans?", None, source="api") as t:
        with t.stage("retrieve"):
            pass
    spans = client.get(f"/traces/{t.id}").json()["spans"]
    assert [s["name"] for s in spans] == ["ScholarRAG ask", "retrieve"]
    assert spans[1]["parent"] == "root"
