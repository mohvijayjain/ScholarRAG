import { forwardRef } from "react";

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  loading: boolean;
}

const SearchBar = forwardRef<HTMLInputElement, SearchBarProps>(function SearchBar(
  { value, onChange, onSubmit, loading },
  ref,
) {
  const empty = value.trim().length === 0;

  return (
    <form
      id="ask"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (!loading && !empty) onSubmit();
      }}
      className="flex w-full items-center gap-2 rounded-full bg-ink p-2"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="ml-3 h-6 w-6 shrink-0 text-lime"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
        strokeLinecap="round"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>

      <label htmlFor="question" className="sr-only">
        Ask a question about your papers
      </label>
      <input
        ref={ref}
        id="question"
        type="text"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={loading}
        placeholder="Ask anything about your papers…"
        className="min-w-0 flex-1 bg-transparent px-1 text-[19px] text-white placeholder:text-[#A3A3A3] focus:outline-none focus-visible:outline-none disabled:opacity-70"
      />

      <button
        type="submit"
        // Disabled only while a request runs; an empty submit is ignored in onSubmit.
        // (A faded lime button on black would drop below 4.5:1 contrast.)
        disabled={loading}
        aria-disabled={loading || empty}
        className="min-h-[50px] shrink-0 rounded-full bg-lime px-6 font-heading text-base font-semibold text-ink disabled:cursor-wait focus-visible:outline-white"
      >
        {loading ? "Thinking…" : "Ask"}
      </button>
    </form>
  );
});

export default SearchBar;
