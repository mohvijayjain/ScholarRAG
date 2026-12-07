import { useState } from "react";
import ReactMarkdown from "react-markdown";
import type { ChatResponse } from "../types";
import { uniquePaperCount } from "../format";

export const EXAMPLE_QUESTIONS = [
  "How does LoRA reduce the number of trainable parameters?",
  "What is the difference between RAG-Sequence and RAG-Token?",
  "How does Self-RAG decide when to retrieve?",
];

interface AnswerCardProps {
  question: string;
  loading: boolean;
  error: string | null;
  result: ChatResponse | undefined;
  traceId: string | null;
  onExample: (question: string) => void;
  onFollowUp: () => void;
}

const smallBtn =
  "rounded-btn border border-border bg-card px-4 py-2 text-sm font-semibold text-ink hover:border-ink";

export default function AnswerCard({
  question,
  loading,
  error,
  result,
  traceId,
  onExample,
  onFollowUp,
}: AnswerCardProps) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.answer);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const idle = !loading && !error && !result;
  const paperCount = result ? uniquePaperCount(result.sources) : 0;

  return (
    <article
      aria-busy={loading}
      className="min-w-0 rounded-card bg-card p-[30px] max-sm:p-6 bento:flex-1"
    >
      {idle && (
        <div>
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
        </div>
      )}

      {!idle && (
        <>
          {result && !loading && (
            <span className="inline-block rounded-full bg-lime px-3 py-1 text-xs font-semibold text-ink">
              Answer · from {paperCount} {paperCount === 1 ? "paper" : "papers"}
            </span>
          )}
          <h2 className="mt-3 break-words text-[26px] font-semibold leading-tight sm:text-[34px]">
            {question}
          </h2>

          <div aria-live="polite">
            {loading && (
              <div className="mt-6">
                <p className="text-sm font-medium text-text-muted">
                  Searching papers and reranking…
                </p>
                <div className="mt-4 space-y-3" aria-hidden="true">
                  {["w-full", "w-11/12", "w-full", "w-4/5", "w-2/3"].map((w, i) => (
                    <div key={i} className={`h-4 ${w} animate-pulse rounded-full bg-chip-muted`} />
                  ))}
                </div>
              </div>
            )}

            {error && !loading && (
              <div
                role="alert"
                className="mt-6 rounded-btn border-2 border-[#B42318] bg-[#FEF3F2] p-4 text-[15px] text-[#B42318]"
              >
                <p className="font-semibold">Something went wrong</p>
                <p className="mt-1 break-words">{error}</p>
              </div>
            )}

            {result && !loading && (
              <div className="answer-md mt-5 text-base leading-[1.65] text-text-body">
                <ReactMarkdown>{result.answer}</ReactMarkdown>
              </div>
            )}
          </div>

          {(result || error) && !loading && (
            <div className="mt-6 flex flex-wrap gap-2">
              {result && (
                <button type="button" onClick={copy} className={smallBtn}>
                  {copied ? "Copied" : "Copy"}
                </button>
              )}
              <button type="button" onClick={onFollowUp} className={smallBtn}>
                Ask a follow-up
              </button>
              {traceId && (
                <a href={`#/traces/${traceId}`} className={smallBtn}>
                  View trace
                </a>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}
