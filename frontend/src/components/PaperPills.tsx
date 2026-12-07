import { useState } from "react";
import type { DocumentItem } from "../types";
import { displayName } from "../format";

const COLLAPSED_LIMIT = 8;

interface PaperPillsProps {
  documents: DocumentItem[];
  selected: string[];
  onToggle: (documentId: string) => void;
  onClear: () => void;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}

const base =
  "inline-flex max-w-full items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition-colors";
const on = "border-ink bg-ink text-white";
const off = "border-border bg-card text-ink hover:border-ink";

export default function PaperPills({
  documents,
  selected,
  onToggle,
  onClear,
  isLoading,
  error,
  onRetry,
}: PaperPillsProps) {
  const [expanded, setExpanded] = useState(false);
  const selectedSet = new Set(selected);

  // When collapsed, still show any selected paper so a selection is never hidden.
  const visible = expanded
    ? documents
    : documents.filter((d, i) => i < COLLAPSED_LIMIT || selectedSet.has(d.document_id));
  const hiddenCount = documents.length - visible.length;

  return (
    <section
      id="papers"
      aria-label="Papers to search"
      className="flex flex-wrap items-center gap-2"
    >
      <span className="mr-1 text-sm font-semibold text-text-muted">Search in</span>

      {isLoading && <span className="text-sm text-text-muted">Loading papers…</span>}

      {error && (
        <span className="flex flex-wrap items-center gap-2 text-sm text-[#B42318]">
          Couldn't load papers: {error}
          <button
            type="button"
            onClick={onRetry}
            className="rounded-btn border border-ink bg-card px-3 py-1 text-ink"
          >
            Retry
          </button>
        </span>
      )}

      {!isLoading && !error && documents.length === 0 && (
        <span className="text-sm text-text-muted">
          No papers yet. Upload a PDF to get started.
        </span>
      )}

      {visible.map((doc) => {
        const isOn = selectedSet.has(doc.document_id);
        return (
          <button
            key={doc.document_id}
            type="button"
            aria-pressed={isOn}
            onClick={() => onToggle(doc.document_id)}
            title={doc.filename}
            className={`${base} ${isOn ? on : off}`}
          >
            <span className="truncate">{displayName(doc.filename)}</span>
            {isOn && <span aria-hidden="true">✓</span>}
          </button>
        );
      })}

      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-expanded={false}
          className={`${base} border-transparent bg-chip-muted text-ink hover:border-ink`}
        >
          +{hiddenCount} more
        </button>
      )}
      {expanded && documents.length > COLLAPSED_LIMIT && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          aria-expanded={true}
          className={`${base} border-transparent bg-chip-muted text-ink hover:border-ink`}
        >
          Show fewer
        </button>
      )}

      {documents.length > 0 && (
        <button
          type="button"
          aria-pressed={selected.length === 0}
          onClick={onClear}
          className={`${base} ${selected.length === 0 ? on : off}`}
        >
          All {documents.length}
          {selected.length === 0 && <span aria-hidden="true">✓</span>}
        </button>
      )}
    </section>
  );
}
