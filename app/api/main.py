from fastapi import FastAPI
from app.api.routes import documents
from app.api.routes import chat
from app.api.routes import upload
from app.api.routes import traces

app = FastAPI(
    title="ScholarRAG API",
    description="Research Paper RAG Assistant",
    version="2.0"
)

app.include_router(
    documents.router
)

app.include_router(
    chat.router
)

app.include_router(
    upload.router
)

app.include_router(
    traces.router
)

@app.get("/")
def home():
    return {
        "message":
        "ScholarRAG API is running"
    }