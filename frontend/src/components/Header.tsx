import { useRef } from "react";

interface HeaderProps {
  view: "ask" | "traces";
  libraryCount: number | null;
  uploading: boolean;
  onFileSelected: (file: File) => void;
}

const pill =
  "inline-flex items-center rounded-full px-4 py-2 text-sm font-semibold transition-colors";

export default function Header({ view, libraryCount, uploading, onFileSelected }: HeaderProps) {
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <a
        href="#ask"
        className="font-heading text-[22px] font-bold tracking-heading text-ink"
        aria-label="ScholarRAG home"
      >
        Scholar
        <span className="rounded-md bg-lime px-1.5 py-0.5">RAG</span>
      </a>

      <nav aria-label="Main" className="flex flex-wrap items-center gap-2">
        <a
          href="#ask"
          aria-current={view === "ask" ? "page" : undefined}
          className={`${pill} text-ink ${view === "ask" ? "bg-card" : "hover:bg-chip-muted"}`}
        >
          Ask
        </a>
        <a href="#papers" className={`${pill} text-ink hover:bg-chip-muted`}>
          Library · {libraryCount ?? "…"}
        </a>
        <a
          href="#/traces"
          aria-current={view === "traces" ? "page" : undefined}
          className={`${pill} text-ink ${view === "traces" ? "bg-card" : "hover:bg-chip-muted"}`}
        >
          Traces
        </a>
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={uploading}
          aria-busy={uploading}
          className={`${pill} bg-ink text-white hover:bg-[#2a2a2a] disabled:cursor-wait disabled:opacity-70`}
        >
          {uploading ? "Uploading…" : "+ Upload PDF"}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".pdf,application/pdf"
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Reset so picking the same file again still fires onChange
            e.target.value = "";
            if (file) onFileSelected(file);
          }}
        />
      </nav>
    </header>
  );
}
