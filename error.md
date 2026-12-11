# Errors and open problems

## Rerank is the slowest stage (found Dec 8, fix applied Dec 8)

Trace `86ecdd4b` ("What is LoRA?", Dec 8): retrieve 3.3 s, **rerank 42.0 s**, LLM 5.0 s, total 50.2 s. Streaming (N1) doesn't help with this part: no text can appear until rerank finishes.

**Why it was slow**
- `BAAI/bge-reranker-base` (~278M parameters) runs on the CPU.
- It scored **30 candidates** per question (15 vector + 15 BM25).
- Each (question, chunk) pair could be up to **512 tokens** (`max_length` wasn't set).

**Most of that work was wasted.** The scores for that question were `0.95, 0.91, 0.27, 0.25, 0.04, …` and then about 0.0 for the last 12. Only 2 chunks were clearly relevant, yet the 2 weak ones (0.27, 0.25) were kept as well, because exactly 4 were always kept (Q8 in `change.md`).

**Fix (in `app/core/rag_pipeline.py`, settings at the top next to the reranker):**
1. **`max_length=256`** on the `CrossEncoder` (`RERANK_MAX_LENGTH`). The 1,000-character chunks rarely need 512 tokens, so this should roughly halve the rerank time.
2. **Fewer candidates:** `k` from 15 to **10** for both vector and BM25 (`RETRIEVE_K`), so at most 20 pairs instead of 30.
3. **Score threshold:** keep at most 4 chunks (`RERANK_TOP_K`), and only those scoring **at least 0.1** (`RERANK_MIN_SCORE`). If none reach 0.1, the single best chunk is kept so the LLM never gets an empty context. The trace's rerank table marks which chunks were kept.

**Still to check**
- Compare rerank time on the Traces page with the 42 s above (and the 15-16 s from Dec 7).
- Rerun the RAGAS evaluation. Fewer candidates (2) and fewer chunks (3) could lower context recall, which was 0.70 before. If it drops, raise `RETRIEVE_K` back to 15 and keep 1 and 3.
- `README.md` still describes `k=15` and "top 4".

## Git: tracing work not committed, and local main has split from GitHub (found Dec 8)

### 1. Local `main` and GitHub's `main` have split

`git status` shows `main...origin/main [ahead 1, behind 1]`:

- **Only on this machine:** `4bba2476` "New Frontend"
- **Only on GitHub:** `0666325e` "Add files via upload" (Nov 23). It adds just `README.md`, an older version that still describes the Streamlit UI.

That's the README conflict left over from G1 in `change.md`. The local README already contains everything in GitHub's copy, plus the React frontend, the new model name and the updated layout. So the fix is to merge GitHub's commit but keep the local README:

```bash
git fetch origin
git merge -s ours origin/main -m "Merge origin/main, keep local README (GitHub copy was the older Streamlit version)"
```

`-s ours` records the merge without changing any files, so uncommitted work stays as it is. Afterwards `git status -sb` should show `[ahead 2]` with no "behind", and `git push` will work without `--force`.

### 2. Tracing work (E5) is not committed

All tracing work exists only in the working tree.

**New, untracked files:**
- `app/core/tracing.py`
- `app/api/routes/traces.py`
- `frontend/src/components/TraceTimeline.tsx`
- `frontend/src/components/TracesPage.tsx`
- `tests/` (`test_tracing.py`, `test_traces_api.py`)
- `change.md`, `error.md`

**Modified files:** `.gitignore`, `README.md`, `app/api/main.py`, `app/api/routes/chat.py`, `app/api/schemas.py`, `app/core/rag_pipeline.py`, `frontend/.gitignore`, `frontend/src/App.tsx`, `frontend/src/api.ts`, `frontend/src/components/AnswerCard.tsx`, `frontend/src/components/Header.tsx`, `frontend/src/types.ts`

Tests pass (21 passed on Dec 8). Run them with the project venv, since system Python is missing `langchain_classic`:

```bash
venv\Scripts\python.exe -m pytest tests/test_tracing.py tests/test_traces_api.py -q
```

Commit after step 1, then push. `.gitignore` already excludes `__pycache__/` and `database/traces.db`, so `git add .` won't pick them up.
