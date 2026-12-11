// Shapes returned by the ScholarRAG FastAPI backend (app/api).

export interface DocumentItem {
  id: number;
  document_id: string;
  filename: string;
  chunks: number;
  upload_date: string;
  status: string;
}

export interface DocumentsResponse {
  documents: DocumentItem[];
}

export interface ChatRequest {
  question: string;
  /** null = search every paper */
  document_ids: string[] | null;
}

export interface Source {
  paper: string | null;
  section: string | null;
  page: number | null;
}

export interface ChatResponse {
  answer: string;
  sources: Source[];
  /** Saved trace for this answer; null when tracing is off */
  trace_id?: string | null;
}

/** Events from POST /chat/stream, in order: sources, token…, then done or error. */
export type ChatStreamEvent =
  | { event: "sources"; data: { sources: Source[] } }
  | { event: "token"; data: { text: string } }
  | { event: "done"; data: { trace_id: string | null } }
  | { event: "error"; data: { message: string; trace_id: string | null } };

/** `document` from POST /upload. Success and duplicate have different shapes. */
export type UploadedDocument =
  | {
      status: "success";
      filename: string;
      document_id: string;
      chunks: number;
    }
  | {
      status: "already_exists";
      message: string;
    }
  | ({ status: string } & Record<string, unknown>);

export interface UploadResponse {
  status: string;
  message: string;
  document: UploadedDocument;
}

/** Error body FastAPI returns for HTTPException */
export interface ApiErrorBody {
  detail: string;
}

// ---- Tracing (GET /traces, GET /traces/{id}) ----

export type StageName = "retrieve" | "rerank" | "llm";

export interface TraceSummary {
  id: string;
  created_at: string | null;
  source: string;
  status: "ok" | "error" | string;
  question: string;
  document_ids: string[] | null;
  model: string | null;
  total_ms: number | null;
  timings: Partial<Record<StageName, number>> & Record<string, number>;
  chunks_kept: number;
  llm_attempts: number | null;
  error: string | null;
  langsmith_url: string | null;
}

export interface TraceHit {
  paper: string | null;
  section: string | null;
  page: number | null;
  document_id: string | null;
  snippet: string;
}

export interface RerankRow extends TraceHit {
  rank: number;
  score: number;
  kept: boolean;
}

export interface TraceDetail extends TraceSummary {
  retrieval: Partial<Record<"vector" | "bm25" | "merged", TraceHit[]>> & Record<string, TraceHit[]>;
  rerank: RerankRow[];
  prompt: string | null;
  answer: string | null;
  llm_waits: { attempt: number; reason: string; wait_s: number }[];
  langsmith_run_id: string | null;
  /** Every step on one clock; null for traces saved before per-step timing */
  spans?: TraceSpan[] | null;
}

/** One step of a question: ms are measured from the moment the question arrived. */
export interface TraceSpan {
  id: string;
  parent: string | null;
  name: string;
  /** chain | retriever | reranker | prompt | llm | wait */
  kind: string;
  start_ms: number;
  end_ms: number;
  status: "ok" | "error" | string;
  error: string | null;
  attrs: Record<string, unknown>;
}

export type TraceSort = "newest" | "oldest" | "slowest" | "fastest";

export interface TraceListParams {
  limit?: number;
  sort?: TraceSort;
  status?: "ok" | "error";
  /** only the last N days */
  days?: number;
  /** text in the question */
  q?: string;
}

export interface TracesResponse {
  traces: TraceSummary[];
  /** how many traces match the filters (traces holds at most `limit`) */
  total: number;
}
