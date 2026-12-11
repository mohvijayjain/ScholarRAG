import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { streamChat } from "./api";
import type { ChatRequest, Source } from "./types";

/**
 * searching: retrieving and reranking (nothing to show yet)
 * streaming: sources are known; answer text is arriving
 * done / error / stopped: finished (an error or a stop keeps any partial answer)
 */
export type ChatPhase = "idle" | "searching" | "streaming" | "done" | "error" | "stopped";

export interface ChatState {
  phase: ChatPhase;
  answer: string;
  sources: Source[] | null;
  traceId: string | null;
  error: string | null;
}

const IDLE: ChatState = { phase: "idle", answer: "", sources: null, traceId: null, error: null };

export function useStreamingChat() {
  const queryClient = useQueryClient();
  const [state, setState] = useState<ChatState>(IDLE);
  const controllerRef = useRef<AbortController | null>(null);

  // Tokens can arrive faster than React needs to repaint: collect them and
  // append once per animation frame.
  const pendingRef = useRef("");
  const frameRef = useRef<number | null>(null);

  const flush = useCallback(() => {
    frameRef.current = null;
    const text = pendingRef.current;
    if (!text) return;
    pendingRef.current = "";
    setState((s) => ({ ...s, answer: s.answer + text }));
  }, []);

  const flushNow = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    flush();
  }, [flush]);

  const ask = useCallback(
    async (body: ChatRequest) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      pendingRef.current = "";
      setState({ ...IDLE, phase: "searching" });
      // A newer question replaces this one: ignore anything this request reports after that.
      const isCurrent = () => controllerRef.current === controller;

      try {
        await streamChat(
          body,
          (e) => {
            if (controller.signal.aborted || !isCurrent()) return;
            switch (e.event) {
              case "sources":
                setState((s) => ({ ...s, phase: "streaming", sources: e.data.sources }));
                break;
              case "token":
                pendingRef.current += e.data.text;
                if (frameRef.current === null) frameRef.current = requestAnimationFrame(flush);
                break;
              case "done":
                flushNow();
                setState((s) => ({ ...s, phase: "done", traceId: e.data.trace_id }));
                break;
              case "error":
                flushNow();
                setState((s) => ({ ...s, phase: "error", error: e.data.message, traceId: e.data.trace_id }));
                break;
            }
          },
          controller.signal,
        );
        if (!isCurrent()) return;
        flushNow();
        // The stream ended without "done" or "error" (e.g. the server restarted).
        setState((s) =>
          s.phase === "searching" || s.phase === "streaming"
            ? { ...s, phase: "error", error: "The answer stream ended unexpectedly." }
            : s,
        );
      } catch (err) {
        if (!isCurrent()) return;
        flushNow();
        if (controller.signal.aborted) {
          setState((s) => ({ ...s, phase: "stopped" }));
        } else {
          setState((s) => ({ ...s, phase: "error", error: err instanceof Error ? err.message : String(err) }));
        }
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
        // Every question (answered, failed or stopped) is saved as a trace.
        queryClient.invalidateQueries({ queryKey: ["traces"] });
      }
    },
    [flush, flushNow, queryClient],
  );

  const stop = useCallback(() => controllerRef.current?.abort(), []);

  // Leaving the page mid-answer stops the request.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const busy = state.phase === "searching" || state.phase === "streaming";
  return { ...state, busy, ask, stop };
}
