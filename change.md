# ScholarRAG: planned improvements

Status: `[ ]` to do · `[x]` done.
Scope: **FE** = frontend only (`frontend/`) · **BE** = backend (`app/`) · **Infra** = setup, CI, hosting.

Backend findings come from the code in commit `4bba2476` ("New Frontend").

## Suggested order

1. **Fix first:** G1, G2
2. **Security:** S1–S3, then R1 (pin dependencies)
3. **Answer quality, cheap fixes:** Q1, Q2, Q4, Q9, Q10, Q11
4. **Frontend quick wins:** F1, F2, F3, F8
5. **Measure properly:** E1, E2, then E5 + E6 (tracing)
6. **Big features:** N1 (streaming), N3 + N4 (clickable citations), E4 (ablation page)
7. **Before deploying beyond your own machine:** R2–R8
8. **Show it off:** D1–D5
9. **Deploy for free:** DP0 + DP1 now, DP2 before the GCP credits run out (see section 8)

---

## 0. Fix first

- [x] **G1. Finish or undo the paused rebase** (done Dec 7: `git rebase --abort`, back on "New Frontend"; the README conflict with GitHub is still to resolve on the next pull)
  `git pull --rebase origin main` (Dec 7) stopped partway and is still paused (checked Dec 7). The working tree shows the old flat layout and `app/api/main.py` is missing, so the API can't start. All work is safe in commit `4bba2476`.
  Fix: stop the backend first (it locks `database/documents.db`), then `git rebase --abort` (back to "New Frontend"). Pull again later and resolve the `README.md` conflict, since both sides added that file.

- [ ] **G2. Stop tracking database files in Git**
  `database/documents.db` is committed. That is what blocked the rebase (the file was open in the running API), and every local upload changes it.
  Fix: add `database/` (SQLite + Chroma) to `.gitignore` and run `git rm --cached database/documents.db`. Also check `uploads/` and other generated files.

## 1. Security (BE)

- [ ] **S1. Upload allows writing files anywhere on the server** (severe)
  `upload.py` saves to `UPLOAD_DIR / file.filename` without cleaning the name, and the "PDF only" check trusts the client-sent `content_type`. A filename like `../app/core/rag_pipeline.py` could overwrite code. There is no size limit.
  Fix: keep only the base name (`Path(file.filename).name`) or generate a UUID name; check the `%PDF-` magic bytes; enforce a size limit (for example 50 MB).

- [ ] **S2. No authentication** (severe)
  Anyone who can reach the API can upload files and spend the NVIDIA quota.
  Fix: at least an API key header for `/upload` and `/chat`, plus rate limiting (for example `slowapi`).

- [ ] **S3. Don't expose internal errors**
  On failure the API returns `detail: str(e)`, so the UI can show raw Python errors and file paths. Logging is only `print`.
  Fix: log the exception on the server (`logging`) and return a friendly message. Pairs with F3's error states.

## 2. Answer quality: core pipeline (BE)

### Bugs and quick fixes

- [ ] **Q1. The LLM never sees section names**
  The prompt context includes `Source:` (the full local file path, such as `E:\ScholarRAG\data\…`) and `Page:`, but not `paper_name` or `section`. The prompt still asks the model to "mention paper and section", so it guesses: the LoRA answer cited "Section 3" while the sources said "4.1". This also lowers RAGAS faithfulness, and it sends local file paths to NVIDIA.
  Fix: build the context from `paper_name`, `section` and `page`, and number the chunks `[1]..[4]` so the answer can cite them in the same order as the source cards (needed for N3).

- [ ] **Q2. Section labels are often wrong**
  `get_section` gives the whole page the *last* heading on it, so text at the top of a page is labelled with a heading from further down.
  Fix: split on Markdown headers first (`MarkdownHeaderTextSplitter`) so each chunk gets the heading it sits under, then split by size. Needs a re-index.

- [ ] **Q3. References and Appendix removal misses a lot**
  `clean_text` runs on one page at a time, so reference lists that continue onto later pages stay in. It only matches unnumbered headings: `# References` is caught, `## 7 References` is not.
  Fix: clean the whole document (all pages joined), stop at the first References / Appendix heading, and allow numbered headings.

- [ ] **Q4. BM25 is stale and rebuilt on every filtered request**
  The global retriever (vector + BM25) is built once at import, so new uploads are missed by keyword search for "all papers" questions until a restart. Searches limited to selected papers reload all 3040 chunks from Chroma and rebuild BM25 **on every request**, which gets slower as the library grows. With an empty database, `EnsembleRetriever(retrievers=[vector, None])` makes the API fail to start.
  Fix: one in-memory BM25 index rebuilt after each upload (or kept per document); filter results by `document_id` instead of rebuilding; fall back to vector-only when BM25 has no documents.

- [ ] **Q5. The model doesn't match the UI or README**
  The default LLM is `nvidia/nemotron-3.5-super-vl-120b-a12b` (`SCHOLARRAG_LLM_MODEL` is not set in `.env`). The README and the UI say "Llama 3.1 70B", and the RAGAS scores were probably measured with the old model. Startup also warns: "type is unknown and inference may fail".
  Fix: choose the model, then update the README and UI (F8), and re-run the RAGAS eval if the model changed.

- [ ] **Q6. Re-indexing creates duplicates; SQLite and Chroma can drift**
  Running `ingest_all_documents()` twice adds every chunk again, and nothing keeps the two stores in sync.
  Fix: skip files already in SQLite (by content hash, see R5); add a small "check consistency" script that compares chunk counts per `document_id`.

- [ ] **Q7. `chat_manager.py` is broken**
  It calls `ask(document_id=...)`, but the parameter is `document_ids`. The API doesn't use it.
  Fix: delete it, or fix the argument.

- [ ] **Q8. The reranker always keeps exactly 4 chunks, however weak**
  Fix: add a minimum rerank score so the bot can answer "I could not find this information" instead of answering from irrelevant text, and skip the LLM call in that case.

- [ ] **Q9. Prompt makes answers long and off-target** (answer relevancy 0.52)
  "Explain technically" plus "mention paper and section" pushes the model into long, background-heavy answers, which RAGAS answer relevancy penalises.
  Fix: "Answer the question directly in the first sentence, then 2–4 sentences of supporting detail. Every statement must be supported by the context." Cap the length.

- [ ] **Q10. BM25 tokenization is too basic**
  `BM25Retriever` splits on whitespace only: no lowercasing, punctuation stays attached ("LoRA," ≠ "lora").
  Fix: pass a `preprocess_func` that lowercases and splits on non-alphanumeric characters.

- [ ] **Q11. MMR picks from too few candidates**
  Vector search uses MMR with `k=15` but the default `fetch_k=20`.
  Fix: set `fetch_k=50`, or compare against plain similarity search with E2's retrieval metrics.

### Bigger retrieval improvements

- [ ] **Q12. Contextual chunk headers**
  Prefix each chunk with its paper and section before embedding (`[Self-RAG — 3.1 Problem Formalization]`), so chunks match questions that name a paper. Needs a re-index.

- [ ] **Q13. Query routing and multi-query**
  Detect which paper a question is about ("in LoRA, …") and search only that paper. For comparison questions, run one sub-query per paper so both are represented (also used by N9).

- [ ] **Q14. Parent-document retrieval**
  Search small chunks, but give the model the larger section around each hit, so answers have enough context.

- [ ] **Q15. Try stronger models**
  Reranker `bge-reranker-large` / `bge-reranker-v2-m3` instead of `bge-reranker-base`; embeddings `bge-base-en-v1.5` instead of `bge-small`. Measure with E2 before switching (slower on CPU; embeddings need a re-index).

- [ ] **Q16. Figures and tables**
  Questions like "what does Table 2 show?" fail today. The current model (Nemotron VL) can read images.
  Fix: index figure and table captions at minimum; optionally extract the images and pass them to the model.

- [ ] **Q17. Answer cache**
  Cache answers to repeated or very similar questions (same question + same papers). Saves NVIDIA quota and makes demos instant.

## 3. Evaluation and tracing (BE)

- [ ] **E1. Fix the evaluation itself first**
  Faithfulness was scored on only 46 of 98 questions because judge calls timed out.
  Fix: lower concurrency (`max_workers=1`), raise the timeout, re-run only NaN rows, and report scores per category (concept, architecture, implementation, comparison, evaluation).

- [ ] **E2. Retrieval metrics without an LLM**
  `test_dataset.json` already has a `source` field per question.
  Fix: compute Hit Rate / Recall@k and MRR at paper level (later page level). Free, deterministic, no NaNs; use it to test Q10–Q15.

- [ ] **E3. Test dataset v2**
  Freeze the current file as v1 (keeps today's scores as the baseline). In v2, with a changelog line per change: ground reference answers in the papers' own wording, add the reference passage and page, remove questions whose answer is only in References/Appendix, name the paper in ambiguous questions, add ~15 unanswerable questions (scored by refusal rate, outside the RAGAS average), and split into dev (~70) and test (~30). Tune on dev, report on test.

- [ ] **E4. Ablation study + Evaluation page** (BE + FE)
  Compare vector-only, BM25-only, hybrid, and hybrid + rerank on the same questions. Show the results as a chart on an "Evaluation" page in the app.

- [x] **E5. Own tracing in SQLite** (BE + FE) (done Dec 7: `app/core/tracing.py`, `database/traces.db`, `GET /traces`, Traces page, `tests/test_tracing.py` + `tests/test_traces_api.py`)
  A `QueryTrace` table next to `DocumentHistory`: question, document_ids, vector hits, BM25 hits, rerank scores, final chunks, prompt, answer, time per stage, retries, error. Saved even when the LLM call fails. `GET /traces` and `GET /traces/{id}`, plus a Traces page in the UI (timeline of stages with chunks and scores). Local and private.

- [ ] **E6. LangSmith (optional, for learning)** (code done Dec 7: `@traceable` on `ask`, `rerank_docs`, `invoke_with_retry`, run ID and URL stored on the trace; tested only with LangSmith off, still to try with a real `LANGSMITH_API_KEY`)
  `@traceable` on `ask()`, `rerank_docs()` and `invoke_with_retry()`; switched on and off with `LANGSMITH_TRACING` in `.env` (off for private PDFs, since traces go to LangSmith's cloud). Store the LangSmith run ID in the E5 trace row and show an "Open in LangSmith" link. Use a separate project (`scholarrag-eval`) for evaluation runs.

- [ ] **E7. Thumbs up / down feedback** (BE + FE)
  Buttons on the answer card, saved with the E5 trace (and sent to LangSmith when E6 is on). Grows the test set from real questions.

## 4. Frontend (FE)

- [ ] **F1. Render math in answers**
  Answers contain LaTeX (for example `$\Delta W = BA$` in the LoRA answer), which currently shows as raw `$...$` text.
  Fix: add `remark-math` + `rehype-katex` to the `react-markdown` renderer in `AnswerCard.tsx`, and load the KaTeX CSS.

- [ ] **F2. Readable paper names**
  14 of the 18 papers show as arXiv IDs (`1706.03762v7`, `2106.09685v2`, ...) in the paper pills and source cards.
  Fix now: a lookup table in the frontend (`1706.03762v7` → "Attention Is All You Need"), with the raw filename as a tooltip. Long term: real titles from N7.

- [ ] **F3. Better waiting and error states**
  A question takes 30 s to 4 min with only a skeleton on screen.
  Fix: an elapsed-time counter ("Thinking… 0:42") and a **Cancel** button that aborts the request (`api.ts` already uses an `AbortController`). Errors say what happened and what to do ("The answer took too long. Try again, or search fewer papers."). N1 (streaming) replaces most of the waiting.

- [ ] **F4. Session history**
  Each new question replaces the previous answer.
  Fix: keep earlier questions, answers and sources in a list (saved in `localStorage`) so you can scroll back.

- [ ] **F5. Search box for papers**
  With 18 papers and more coming, a "Filter papers" input is faster than expanding "+10 more".

- [ ] **F6. Drag and drop upload**
  Drop a PDF anywhere on the page, with a clear "Indexing can take a minute" message.

- [ ] **F7. Automated tests**
  Vitest + React Testing Library for `format.ts` (source merging, filenames) and the answer card states (empty, loading, error, answer); one Playwright end-to-end run (load papers → ask → see sources).

- [ ] **F8. Label the static cards honestly**
  "How it was found" (15 / 15 / top 4) and "RAGAS score" are fixed values, the same for every answer, but they look like live data.
  Fix: label them, for example "Pipeline settings" and "Tested on 100 questions", and show all four RAGAS scores including answer relevancy 0.52. Show the model actually in use, not "Llama 3.1 70B" (see Q5). N5 makes the pipeline card live.

- [ ] **F9. Design polish (frontend-design skill review)** (pending decision)
  Proposed in the "Bento Spotlight (refined)" preview on the design canvas: deliberate fonts (Schibsted Grotesk for the interface, Literata for answer text), different shapes per element instead of identical 24px cards, the question as the answer heading, no decorative label above the answer, "Section 3.1, page 4" instead of "§3.1 · page 4", true black instead of `#111111`, "Upload a paper", filled pills without "✓", a lime keyboard focus ring, and one animation (the 4 kept passages filling in) that respects reduced-motion settings.

- [ ] **F10. Dark mode**
  A dark theme that follows the system setting, with a toggle.

- [ ] **F11. Export answers and citations**
  Copy an answer as Markdown; copy a source as a BibTeX citation (useful for students writing papers). BibTeX needs real metadata from N7.

## 5. New features (BE + FE)

- [ ] **N1. Streaming answers**
  Show the answer word by word as it is generated (server-sent events from `/chat/stream`), instead of a blank wait of 30 s to 4 min. Biggest improvement to how the app feels; also shortens how long each request holds a server thread (R4).

- [ ] **N2. Real follow-up questions**
  Every question is answered on its own today. Rewrite a follow-up ("and how is it trained?") into a standalone question using the previous turn before retrieval.

- [ ] **N3. Clickable inline citations**
  Answers contain [1] [2] matching the source cards (needs Q1). Hovering shows the retrieved passage; clicking opens the PDF at that page (N4).

- [ ] **N4. Clickable sources: open the PDF at the cited page**
  Backend: serve `data/` as static files (one `StaticFiles` mount). Frontend: link to `/api/files/<name>.pdf#page=N`, ideally in a side panel.

- [ ] **N5. Real pipeline numbers**
  `/chat` returns per-answer retrieval stats (vector hits, BM25 hits, rerank scores, model used), which makes the "How it was found" card live (F8). Shares its data with E5.

- [ ] **N6. Add a paper by arXiv link**
  Paste `arxiv.org/abs/2310.11511` (or just the ID); the backend downloads the PDF and indexes it.

- [ ] **N7. Paper metadata on upload**
  Extract title, authors, year and abstract (from arXiv for N6, from PDF metadata or the first page otherwise) and store them in SQLite. Replaces F2's lookup table and enables F11's BibTeX.

- [ ] **N8. Library management**
  The "Library" link only scrolls to the paper pills.
  Fix: a library view (title, chunks, upload date, status) with a delete button. Needs a `DELETE /documents/{id}` endpoint that removes the SQLite row and the Chroma chunks.

- [ ] **N9. Compare mode**
  "Compare DPR and BM25" returns a side-by-side table, with retrieval run separately for each paper (Q13) so both are covered.

- [ ] **N10. Suggested questions**
  Three follow-up suggestions under each answer, and a few starter questions per paper in the empty state.

- [ ] **N11. Swappable LLM provider**
  Choose NVIDIA NIM or a local model through Ollama in `.env`, for offline and private use (no question or chunk leaves the machine).

## 6. Reliability and production (BE / Infra)

- [ ] **R1. Dependencies are unpinned** (severe)
  `requirements.txt` has zero `==` pins. A fresh install pulls the newest LangChain, Chroma and torch, and imports like `langchain_classic` break when packages move.
  Fix: `pip freeze > requirements.lock` from the working venv, or pin the key packages. Keep the frontend's `package-lock.json` committed.

- [ ] **R2. Memory**
  The embedding model loads twice (`ingest.py` and `rag_pipeline.py` each create `HuggingFaceEmbeddings`), alongside the reranker, torch and every chunk in RAM. The dev servers were killed for low memory on Dec 7, and each extra uvicorn worker loads all of it again.
  Fix: one shared embeddings instance (for example `app/core/models.py`), loaded in a FastAPI `lifespan` startup instead of at import; a single worker per model copy.

- [ ] **R3. Local files as the database**
  SQLite and Chroma on local disk can't be shared between workers or servers, and on most cloud hosts the disk is wiped on redeploy.
  Fix: a persistent volume at minimum; a Chroma server or hosted vector DB plus Postgres for real scaling.

- [ ] **R4. Requests can run for 20+ minutes**
  The LLM call has a 200 s timeout with up to 6 retries and `time.sleep` backoff (up to 60 s). The browser gives up at 5 minutes, but the server keeps working and spending quota, and each request holds a server thread the whole time.
  Fix: one overall deadline (for example 4 minutes total), fewer retries, and streaming (N1) or a job ID that the client polls.

- [ ] **R5. Uploads block the request and aren't atomic**
  Indexing runs inside the request (over a minute). `/upload` saves the file before checking for duplicates, leaving stray copies. Chroma is written before SQLite, so a failure leaves orphaned chunks. Duplicates are matched by filename only (same file under a new name is indexed twice), and two simultaneous uploads of the same file can both get through.
  Fix: check for duplicates before saving; a background job with status (`processing` → `completed` / `failed`); write SQLite as `processing` first; add a content hash (SHA-256) as a unique key.

- [ ] **R6. First start needs internet**
  The embedding and reranker models download from Hugging Face on first boot, which is slow and fails offline.
  Fix: download them at build time (D1) or cache `HF_HOME` on a volume.

- [ ] **R7. Production setup**
  The `/api` proxy only exists in the Vite dev server.
  Fix: let FastAPI serve `frontend/dist`, or add CORS for the frontend's origin, or put both behind a reverse proxy (nginx).

- [ ] **R8. Health checks**
  Add `/health` (process is up) and `/ready` (Chroma and models loaded), for Docker and hosting platforms.

## 7. Deployment, CI and portfolio (Infra)

- [ ] **D1. Docker + docker-compose**
  One command starts the API and the frontend, with models downloaded at build time (R6) and the database on a volume (R3).

- [ ] **D2. CI on GitHub Actions**
  On each push: lint (`ruff`), type checks, backend tests with a mocked LLM, frontend build and tests (F7).

- [ ] **D3. Live demo**
  Host it (for example Hugging Face Spaces or Render) with a few papers preloaded, uploads disabled or limited, and a per-visitor question limit (S2).

- [ ] **D4. README refresh**
  A 30-second demo GIF at the top, an updated architecture diagram (new `app/` layout, React frontend, tracing), and the run commands for the new structure.

- [ ] **D5. Update the case study**
  Before/after scores (E1–E4), what changed and why, and what the evaluation taught you.

## 8. Deployment on the free tier (Infra)

Budget: free tier + free credits only, no paid plan.
The problem: always-free machines on GCP and AWS have **1 GB RAM** (GCP e2-micro, AWS t2/t3.micro). Today the backend needs **4–8 GB** (torch, two copies of the embedding model, `bge-reranker-base`, all chunks in RAM), so it does not fit as it is.

Plan: **DP1 now → DP2 before the credits run out**. DP3 is an optional always-on demo link.
Before anything is public: G1, S1, S2, R1, R2, R8, Q4 (empty-database crash), and the NVIDIA key in Secret Manager / SSM, never in the image.

- [ ] **DP0. Safety first (day one, both clouds)**
  Set a **budget alert at $1** (GCP Billing → Budgets; AWS Budgets). Watch for public IPv4 charges, disk snapshots and egress. Pick a free-tier region (for GCP e2-micro: one of the US regions in the Always Free list).

- [ ] **DP1. Use the free credits on an 8 GB VM (no pipeline changes)**
  GCP: **$300 for 90 days** for new accounts covers an **e2-standard-2 (8 GB)** for the whole trial; the VM stops when the trial ends unless you upgrade (no automatic charges). AWS alternative: the credit-based free plan for new accounts (check current terms) covers a t3.large (8 GB) for a few months.
  Setup: Docker Compose with two containers:
  - **API** (uvicorn, models downloaded at build time, see R6/D1)
  - **Caddy**: serves `frontend/dist`, forwards `/api/*` to the API **with the `/api` prefix stripped** (backend routes have no prefix), 5-minute timeouts for `/chat`, automatic HTTPS.
  Copy the existing `database/` (Chroma + SQLite) and `data/` to the VM's persistent disk; no re-index needed with the same embedding model.

- [ ] **DP2. Slim the backend to fit the always-free e2-micro (1 GB) permanently** (BE, needs approval to change backend code)
  - Embeddings: `fastembed` (ONNX, no torch) with the same `BAAI/bge-small-en-v1.5`; also faster on CPU.
  - Reranker: `ms-marco-MiniLM-L-6-v2` (~90 MB) instead of `bge-reranker-base` (~1.1 GB), or NVIDIA's hosted reranker through the existing NVIDIA API.
  - One shared model instance loaded at startup (R2); drop `torch` and `sentence-transformers` from requirements.
  - 2 GB swap file on the VM.
  Expected RAM: about 700–800 MB, tight but doable. Costs: one re-index of all papers; check quality with E2 + RAGAS before switching (the smaller reranker may score lower); slower on the shared e2-micro CPU.

- [ ] **DP3. Optional: always-on demo on Hugging Face Spaces (free)**
  Free CPU Space: 2 vCPU, 16 GB RAM, runs the current code in Docker. The index (about 27 MB of Chroma) goes inside the image. It sleeps when idle (about 1 minute to wake up) and the disk resets on restart, so **disable uploads** in this demo and add a per-visitor question limit (S2).

- [ ] **DP4. Avoid these (they break long `/chat` requests or lose data)**
  - AWS App Runner (request timeout ~120 s), API Gateway (29 s by default), Lambda (torch size, cold starts)
  - Cloud Run / ECS Fargate **until R3** (disk is wiped on restart)
  - Free static hosts as an `/api` proxy (Netlify / Vercel cut proxied requests off after ~10–30 s): serve the frontend from the same VM instead
  - Load balancer defaults if one is added: GCP HTTPS LB backend timeout 30 s, AWS ALB idle timeout 60 s. Raise them, or use streaming (N1).

- [ ] **DP5. Later, if it outgrows the free tier**
  After R3 (hosted vector DB + Postgres), move the API to **GCP Cloud Run** (timeouts up to 60 min, streaming, scales to zero).

---

## Done

- [x] New React + TypeScript frontend in `frontend/` ("Bento Spotlight" design)
- [x] Removed the old Streamlit UI (`app/ui/`, `streamlit` in `requirements.txt`)
- [x] Wordmark changed to "ScholarRAG"
- [x] G1: paused rebase undone
- [x] E5: local tracing + Traces page (E6 LangSmith wired, not yet tried with a real key)

## Findings from the first traces (Dec 7)

- **The reranker is the bottleneck, not the LLM.** Two questions: rerank 15.8 s of 21.7 s (73%) and 14.8 s of 17.5 s (84%); LLM 2–4 s; retrieval 0.7–1.7 s. Speed work should start with the reranker: `max_length=256` on the `CrossEncoder`, fewer candidates (25–29 today), or a smaller / ONNX model (also DP2). Measure each change in the Traces tab.
- **Chunks still contain raw Markdown and HTML** (`<br>`, `|---|` table rows, `<!-- Start of picture text -->`, `<sup>`), visible in the rerank table. Supports Q3 (cleaning) and Q16 (tables and figures).
