import type {
  ChatRequest,
  ChatResponse,
  ChatStreamEvent,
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

  if (!res.ok) throw await errorFrom(res);

  return (await res.json()) as T;
}

async function errorFrom(res: Response): Promise<ApiError> {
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
  return new ApiError(detail, res.status);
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

/**
 * POST /chat/stream: calls `onEvent` for each server-sent event as it arrives.
 * Resolves when the stream ends. Rejects with ApiError if the request fails, or
 * if nothing arrives for 5 minutes. Abort `signal` to stop (the server then
 * saves the trace as stopped).
 *
 * EventSource only supports GET, so this reads the fetch body directly.
 */
export async function streamChat(
  body: ChatRequest,
  onEvent: (e: ChatStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  // Abort if the stream goes quiet for too long; reset on every chunk.
  const idle = new AbortController();
  let timer = window.setTimeout(() => idle.abort(), LONG_TIMEOUT_MS);
  const resetTimer = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => idle.abort(), LONG_TIMEOUT_MS);
  };
  const stopOnSignal = () => idle.abort();
  signal.addEventListener("abort", stopOnSignal);

  try {
    let res: Response;
    try {
      res = await fetch(`${BASE}/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(body),
        signal: idle.signal,
      });
    } catch (err) {
      throw abortOrNetworkError(err, signal);
    }
    if (!res.ok) throw await errorFrom(res);
    if (!res.body) throw new ApiError("The browser could not read the answer stream.", 0);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        throw abortOrNetworkError(err, signal);
      }
      if (chunk.done) break;
      resetTimer();
      buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r\n/g, "\n");

      // Events are separated by a blank line.
      let end: number;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const parsed = parseEvent(block);
        if (parsed) onEvent(parsed);
      }
    }
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", stopOnSignal);
  }
}

function parseEvent(block: string): ChatStreamEvent | null {
  let event = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  if (data.length === 0) return null;
  try {
    return { event, data: JSON.parse(data.join("\n")) } as ChatStreamEvent;
  } catch {
    return null;
  }
}

function abortOrNetworkError(err: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) return err; // the user pressed Stop: let the caller see the AbortError
  if (err instanceof DOMException && err.name === "AbortError") {
    return new ApiError(
      `No answer arrived for ${Math.round(LONG_TIMEOUT_MS / 60000)} minutes, so the request was stopped.`,
      0,
    );
  }
  return new ApiError("The connection to the ScholarRAG API was lost. Is the backend running on port 8000?", 0);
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
