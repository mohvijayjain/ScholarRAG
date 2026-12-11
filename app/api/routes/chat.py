from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from app.api.schemas import (
    ChatRequest,
    ChatResponse
)

from app.core.rag_pipeline import ask, ask_stream
from app.core.streaming import source_of, sse_from_thread


router = APIRouter()


@router.post(
    "/chat",
    response_model=ChatResponse
)
def chat(request: ChatRequest):

    try:

        result = ask(
            question=request.question,
            document_ids=request.document_ids,
            trace_source="api"
        )


    except Exception as e:

        raise HTTPException(
            status_code=500,
            detail=str(e)
        )


    sources = [
        source_of(doc)
        for doc in result["retrieved_chunks"]
    ]


    return {

        "answer":
        result["answer"],

        "sources":
        sources,

        "trace_id":
        result.get("trace_id")

    }


@router.post("/chat/stream")
async def chat_stream(request: ChatRequest):
    """Same as /chat, but the answer arrives as server-sent events while it is
    generated: "sources", then "token" pieces, then "done" or "error"."""

    events = sse_from_thread(
        lambda: ask_stream(
            question=request.question,
            document_ids=request.document_ids,
            trace_source="api"
        )
    )

    return StreamingResponse(
        events,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",  # tell proxies such as nginx not to buffer
        },
    )
