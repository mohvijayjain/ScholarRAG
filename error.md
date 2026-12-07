# Errors and open problems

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
