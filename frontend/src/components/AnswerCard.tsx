import { useState } from "react";
import ReactMarkdown from "react-markdown";
import type { Source } from "../types";
import type { ChatPhase } from "../useStreamingChat";
import { uniquePaperCount } from "../format";

export const EXAMPLE_QUESTIONS = [
  "How does LoRA reduce the number of trainable parameters?",
  "What is the difference between RAG-Sequence and RAG-Token?",
  "How does Self-RAG decide when to retrieve?",
];

interface AnswerCardProps {
  question: string;
  phase: ChatPhase;
  /** The answer so far: grows while streaming, kept after an error or a stop */
  answer: string;
  sources: Source[] | null;
  error: string | null;
  traceId: string | null;
  onStop: () => void;
  onExample: (question: string) => void;
  onFollowUp: () => void;
}

const smallBtn =
  "rounded-btn border border-border bg-card px-4 py-2 text-sm font-semibold text-ink hover:border-ink";

function Skeleton() {
  return (
    <div className="mt-4 space-y-3" aria-hidden="true">
      {["w-full", "w-11/12", "w-full", "w-4/5", "w-2/3"].map((w, i) => (
        <div key={i} className={`h-4 ${w} animate-pulse rounded-full bg-chip-muted`} />
      ))}
    </div>
  );
}

export default function AnswerCard({
  question,
  phase,
  answer,
  sources,
  error,
  traceId,
  onStop,
  onExample,
  onFollowUp,
}: AnswerCardProps) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!answer) return;
    try {
      await navigator.clipboard.writeText(answer);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const busy = phase === "searching" || phase === "streaming";
  const finished = phase === "done" || phase === "error" || phase === "stopped";
  const paperCount = sources ? uniquePaperCount(sources) : 0;
  const papers = `${paperCount} ${paperCount === 1 ? "paper" : "papers"}`;

  if (phase === "idle") {
    return (
      <article className="min-w-0 rounded-card bg-card p-[30px] max-sm:p-6 bento:flex-1">
        <h2 className="text-[26px] font-semibold leading-tight sm:text-[34px]">
          Ask anything about your papers
        </h2>
        <p className="mt-3 text-base text-text-muted">
          Answers cite the paper, section and page they came from. Try one of these:
        </p>
        <ul className="mt-5 flex flex-col gap-2">
          {EXAMPLE_QUESTIONS.map((q) => (
            <li key={q}>
              <button
                type="button"
                onClick={() => onExample(q)}
                className="w-full rounded-btn border border-border bg-thumb-bg px-4 py-3 text-left text-[15px] font-medium text-ink hover:border-ink"
              >
                {q}
              </button>
            </li>
          ))}
        </ul>
      </article>
    );
  }

  // One short status line for screen readers; the growing answer itself is not
  // announced token by token.
  const status =
    phase === "searching"
      ? "Searching papers and reranking…"
      : phase === "streaming" && !answer
        ? `Found passages in ${papers}. Writing the answer…`
        : phase === "streaming"
          ? "Writing the answer…"
          : phase === "done"
            ? "Answer complete."
            : phase === "stopped"
              ? "Stopped before the answer finished."
              : "";

  return (
    <article
      aria-busy={busy}
      className="min-w-0 rounded-card bg-card p-[30px] max-sm:p-6 bento:flex-1"
    >
      {phase === "done" && (
        <span className="inline-block rounded-full bg-lime px-3 py-1 text-xs font-semibold text-ink">
          Answer · from {papers}
        </span>
      )}
      <h2 className="mt-3 break-words text-[26px] font-semibold leading-tight sm:text-[34px]">
        {question}
      </h2>

      <p
        aria-live="polite"
        className={
          busy || phase === "stopped"
            ? "mt-6 text-sm font-medium text-text-muted"
            : "sr-only"
        }
      >
        {status}
      </p>

      {busy && !answer && <Skeleton />}

      {answer && (
        <div
          className={`answer-md mt-5 text-base leading-[1.65] text-text-body${
            phase === "streaming" ? " is-streaming" : ""
          }`}
        >
          <ReactMarkdown>{answer}</ReactMarkdown>
        </div>
      )}

      {phase === "error" && (
        <div
          role="alert"
          className="mt-6 rounded-btn border-2 border-[#B42318] bg-[#FEF3F2] p-4 text-[15px] text-[#B42318]"
        >
          <p className="font-semibold">
            {answer ? "The answer stopped partway" : "Something went wrong"}
          </p>
          <p className="mt-1 break-words">{error}</p>
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        {busy && (
          <button type="button" onClick={onStop} className={smallBtn}>
            Stop
          </button>
        )}
        {finished && answer && (
          <button type="button" onClick={copy} className={smallBtn}>
            {copied ? "Copied" : "Copy"}
          </button>
        )}
        {finished && (
          <button type="button" onClick={onFollowUp} className={smallBtn}>
            Ask a follow-up
          </button>
        )}
        {finished && traceId && (
          <a href={`#/traces/${traceId}`} className={smallBtn}>
            View trace
          </a>
        )}
      </div>
    </article>
  );
}
