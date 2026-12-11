# Fixes

Short list of what was fixed and how. Details are in `change.md` and `error.md`.

| # | Problem | Fix |
|---|---|---|
| G1 | `git pull --rebase` stopped halfway; the API couldn't start | `git rebase --abort`, back on "New Frontend" |
| Git | Local `main` and GitHub's `main` had split (README conflict) | `git merge -s ours origin/main`: kept the newer local README (commit `0d6400fe`) |
| UI | Old Streamlit UI | Replaced by a React + TypeScript frontend in `frontend/` |
| E5 | No way to see what happened inside a question | Tracing saved in SQLite (`database/traces.db`), `GET /traces`, Traces page in the UI |
| N1 | The whole answer appeared only at the end | `/chat/stream`: sources arrive right after rerank, then the answer word by word (`app/core/streaming.py`, `useStreamingChat.ts`) |
| Rerank | Rerank took 15–42 s per question | Pairs cut to 256 tokens, 10 candidates per retriever instead of 15, keep at most 4 chunks scoring ≥ 0.1. Still about 7–10 s on CPU (see below) |
| Q8 | Reranker always kept 4 chunks, even weak ones | Keep only chunks scoring ≥ 0.1; if none do, keep the best one |
| Q1 | The LLM never saw section names, so it guessed them; local file paths were sent to NVIDIA | Context labelled `[n] paper · §section · page`, no file paths; the prompt says to cite `[n]` and never invent a section |
| Q1 (UI) | Source card numbers didn't match the answer's `[n]` when chunks from the same page were merged | Each card shows its original chunk numbers (e.g. `[1] [2]`) and all its sections |
| Q4 | BM25 missed new uploads until a restart, was rebuilt from Chroma on every filtered question, and an empty DB crashed the API | One shared in-memory BM25 index (`app/core/bm25_index.py`): built once at startup, extended on upload, filtered by `document_id`; vector-only when it's empty |

## Still open

- **Rerank is still slow (~7.5 s for 20 chunks on this CPU).** Options: the smaller `ms-marco-MiniLM-L-12-v2` (~1.8 s), a GPU, or a hosted rerank service.
- **After the rerank change, rerun the RAGAS evaluation.** Context recall was 0.70 before; if it drops, set `RETRIEVE_K` back to 15.
- **`README.md` still says `k=15` and "top 4".**
