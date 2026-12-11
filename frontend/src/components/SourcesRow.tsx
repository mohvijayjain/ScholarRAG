import type { Source } from "../types";
import { displayName, mergeSources } from "../format";

function PageThumb({ index }: { index: number }) {
  // 5 thin bars; one or two lime ones whose positions vary per card
  const limeBars = new Set([index % 5, index % 2 === 0 ? (index + 2) % 5 : -1]);
  const widths = ["w-full", "w-4/5", "w-full", "w-3/5", "w-5/6"];
  return (
    <div
      aria-hidden="true"
      className="flex w-[78px] shrink-0 flex-col justify-center gap-1.5 rounded-btn bg-thumb-bg p-3"
    >
      {widths.map((w, i) => (
        <span
          key={i}
          className={`block h-1 rounded-full ${w} ${limeBars.has(i) ? "bg-lime" : "bg-border"}`}
        />
      ))}
    </div>
  );
}

export default function SourcesRow({ sources }: { sources: Source[] }) {
  const merged = mergeSources(sources);

  return (
    <section aria-labelledby="sources-heading" className="mt-8">
      <h2 id="sources-heading" className="text-lg font-semibold">
        Where this came from
      </h2>

      {merged.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">No sources were returned for this answer.</p>
      ) : (
        <ol className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-[14px]">
          {merged.map((s, i) => (
            <li
              key={s.key}
              className={`flex gap-4 rounded-source border-2 bg-card p-3 ${
                i === 0 ? "border-ink" : "border-transparent"
              }`}
            >
              <PageThumb index={i} />
              <div className="min-w-0 py-1">
                <span className="text-xs font-semibold text-text-muted">
                  {s.numbers.map((n) => `[${n}]`).join(" ")}
                </span>
                <p className="font-bold leading-snug text-ink [overflow-wrap:anywhere]">
                  {displayName(s.paper)}
                </p>
                <p className="mt-1 text-xs text-text-muted [overflow-wrap:anywhere]">
                  {s.sections.length ? s.sections.map((sec) => `§${sec}`).join(", ") : "§—"} · page{" "}
                  {s.page ?? "—"}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
