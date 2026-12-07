import type {
  ChatRequest,
  ChatResponse,
  DocumentsResponse,
  TraceDetail,
  TraceListParams,
  TracesResponse,
  UploadResponse,
} from "./types";

// Always go through the Vite proxy: /api/* -> http://127.0.0.1:8000/*
const BASE = "/api";

/** /chat can take 2-4 minutes on the free-tier LLM; uploads index for ~1 min. */
const LONG_TIMEOUT_MS = 5 * 60 * 1000;
const SHORT_TIMEOUT_MS = 30 * 1000;

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new ApiError(
        `The request timed out after ${Math.round(timeoutMs / 60000)} minutes.`,
        0,
      );
    }
    throw new ApiError(
      "Could not reach the ScholarRAG API. Is the backend running on port 8000?",
      0,
    );
  } finally {
    window.clearTimeout(timer);
  }

  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body: unknown = await res.json();
      if (body && typeof body === "object" && "detail" in body) {
        const d = (body as { detail: unknown }).detail;
        // FastAPI 422 returns a list of validation errors; 4xx/5xx return a string
        detail = typeof d === "string" ? d : JSON.stringify(d);
      }
    } catch {
      // A non-JSON 5xx comes from the Vite proxy itself (backend down or unreachable)
      if (res.status >= 500) {
        detail = "The ScholarRAG API did not respond. Is uvicorn running on port 8000?";
      }
    }
    throw new ApiError(detail, res.status);
  }

  return (await res.json()) as T;
}

export function getDocuments(): Promise<DocumentsResponse> {
  return request<DocumentsResponse>("/documents", { method: "GET" }, SHORT_TIMEOUT_MS);
}

export function postChat(body: ChatRequest): Promise<ChatResponse> {
  return request<ChatResponse>(
    "/chat",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    LONG_TIMEOUT_MS,
  );
}

export function uploadPdf(file: File): Promise<UploadResponse> {
  const form = new FormData();
  form.append("file", file);
  // Do not set Content-Type: the browser adds the multipart boundary.
  return request<UploadResponse>("/upload", { method: "POST", body: form }, LONG_TIMEOUT_MS);
}

export function getTraces(params: TraceListParams = {}): Promise<TracesResponse> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  return request<TracesResponse>(`/traces?${query}`, { method: "GET" }, SHORT_TIMEOUT_MS);
}

export function getTrace(id: string): Promise<TraceDetail> {
  return request<TraceDetail>(`/traces/${encodeURIComponent(id)}`, { method: "GET" }, SHORT_TIMEOUT_MS);
}
