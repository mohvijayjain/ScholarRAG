import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import { getTrace, getTraces } from "../api";
import { displayName } from "../format";
import type { RerankRow, TraceDetail, TraceHit, TraceListParams, TraceSort, TraceSummary } from "../types";
import TraceTimeline, { formatDuration } from "./TraceTimeline";

/* ---------------- filters ---------------- */

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "ok", label: "Success" },
  { value: "error", label: "Error" },
] as const;

const DATE_FILTERS = [
  { value: "", label: "All dates" },
  { value: "1", label: "Last 24 hours" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
] as const;

const SORTS: { value: TraceSort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "slowest", label: "Most time taken" },
  { value: "fastest", label: "Least time taken" },
];

type StatusFilter = (typeof STATUS_FILTERS)[number]["value"];

/* ---------------- helpers ---------------- */

function timeAgo(iso: string | null): string {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const s = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString();
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function where(hit: { paper: string | null; page: number | null; section: string | null }): string {
  return `${displayName(hit.paper)} · page ${hit.page ?? "—"} · §${hit.section ?? "—"}`;
}

function StatusBadge({ status }: { status: string }) {
  const ok = status === "ok";
  return (
    <span
      className={`inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-[11px] font-semibold ${
        ok ? "bg-[#EEF6EA] text-[#2E7D32]" : "bg-[#FDF1F0] text-[#C8291D]"
      }`}
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
      {ok ? "Success" : "Error"}
    </span>
  );
}

const panel = "rounded-[16px] border border-border bg-card";
const selectCls =
  "h-9 w-full rounded-[10px] border border-border bg-bg px-2.5 text-[13px] text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink";

/* ---------------- list panel ---------------- */

function TraceListPanel({
  traces,
  total,
  selectedId,
  search,
  onSearch,
  status,
  onStatus,
  days,
  onDays,
  sort,
  onSort,
  loading,
  error,
}: {
  traces: TraceSummary[];
  total: number | null;
  selectedId: string | null;
  search: string;
  onSearch: (v: string) => void;
  status: StatusFilter;
  onStatus: (v: StatusFilter) => void;
  days: string;
  onDays: (v: string) => void;
  sort: TraceSort;
  onSort: (v: TraceSort) => void;
  loading: boolean;
  error: string | null;
}) {
  return (
    <aside aria-label="Traces" className={`${panel} bento:sticky bento:top-4`}>
      <div className="border-b border-border p-3.5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-ink">Questions</h2>
          <span className="font-mono text-xs text-text-muted" aria-live="polite">
            {total == null ? "…" : `${traces.length} of ${total}`}
          </span>
        </div>

        <div className="relative mt-2.5">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#9A9A93]"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <label htmlFor="trace-search" className="sr-only">
            Search questions
          </label>
          <input
            id="trace-search"
            type="search"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Search questions"
            className={`${selectCls} pl-8`}
          />
        </div>

        <div role="group" aria-label="Filter by status" className="mt-2.5 flex gap-0.5 rounded-[10px] bg-bg p-0.5">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={status === f.value}
              onClick={() => onStatus(f.value)}
              className={`h-7 flex-1 rounded-[8px] text-xs font-medium ${
                status === f.value ? "bg-card text-ink shadow-sm" : "text-text-muted hover:text-ink"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="trace-date" className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-text-muted">
              Date
            </label>
            <select id="trace-date" value={days} onChange={(e) => onDays(e.target.value)} className={selectCls}>
              {DATE_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="trace-sort" className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-text-muted">
              Sort
            </label>
            <select id="trace-sort" value={sort} onChange={(e) => onSort(e.target.value as TraceSort)} className={selectCls}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error ? (
        <p role="alert" className="p-4 text-sm text-[#C8291D]">
          Couldn't load traces: {error}
        </p>
      ) : traces.length === 0 ? (
        <p className="p-5 text-center text-sm text-text-muted">{loading ? "Loading…" : "No questions match these filters."}</p>
      ) : (
        <ul className="max-h-[260px] overflow-y-auto p-1.5 bento:max-h-[calc(100vh-300px)]">
          {traces.map((t) => {
            const active = t.id === selectedId;
            return (
              <li key={t.id}>
                <a
                  href={`#/traces/${encodeURIComponent(t.id)}`}
                  aria-current={active ? "true" : undefined}
                  className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 rounded-[10px] border-l-[3px] px-2.5 py-2.5 ${
                    active ? "border-[#8DB31A] bg-[#F3F9E1]" : "border-transparent hover:bg-[#FAFAF7]"
                  }`}
                >
                  <span className="truncate text-[13px] font-medium text-ink">{t.question}</span>
                  <span className="text-right font-mono text-xs text-ink">{formatDuration(t.total_ms)}</span>
                  <span className="col-span-2 flex items-center gap-2 text-xs text-text-muted">
                    <StatusBadge status={t.status} />
                    <time dateTime={t.created_at ?? undefined} title={formatDate(t.created_at)}>
                      {timeAgo(t.created_at)}
                    </time>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

/* ---------------- trace header + key numbers ---------------- */

function CopyIdButton({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(id);
          setCopied(true);
        } catch {
          window.prompt("Trace ID", id);
        }
      }}
      className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-border bg-card px-3 text-[13px] font-medium text-ink hover:border-[#C9C9C2] hover:bg-[#FAFAF7]"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="h-3.5 w-3.5">
        <rect x="9" y="9" width="12" height="12" rx="2" />
        <path d="M5 15V5a2 2 0 0 1 2-2h10" />
      </svg>
      {copied ? "Copied" : "Copy ID"}
    </button>
  );
}

function TraceHeader({ trace }: { trace: TraceDetail }) {
  const total = trace.total_ms ?? 0;
  const share = (ms: number | undefined) => (ms != null && total > 0 ? `${Math.round((ms / total) * 100)}%` : "");
  const waited = trace.llm_waits.reduce((sum, w) => sum + w.wait_s, 0);
  const attempts = trace.llm_attempts ?? 0;
  const kpis: { label: string; value: string; note?: string; warn?: boolean }[] = [
    { label: "Total time", value: formatDuration(trace.total_ms) },
    { label: "Retrieval", value: formatDuration(trace.timings.retrieve), note: share(trace.timings.retrieve) },
    { label: "Rerank", value: formatDuration(trace.timings.rerank), note: share(trace.timings.rerank) },
    { label: "LLM", value: formatDuration(trace.timings.llm), note: share(trace.timings.llm) },
    { label: "LLM attempts", value: String(attempts || "—"), note: waited ? `${waited}s waiting` : "no retries", warn: attempts > 1 },
    { label: "Chunks kept", value: String(trace.chunks_kept), note: trace.rerank.length ? `of ${trace.rerank.length}` : "" },
  ];

  return (
    <section aria-labelledby="trace-heading" className={panel}>
      <div className="px-5 pb-4 pt-4">
        <p className="text-xs text-text-muted">
          <a href="#/traces" className="hover:text-ink">
            Traces
          </a>{" "}
          / <span className="font-mono">{trace.id.slice(0, 8)}</span>
        </p>
        <div className="mt-1.5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 id="trace-heading" className="break-words text-xl font-semibold leading-snug text-ink">
                {trace.question}
              </h2>
              <StatusBadge status={trace.status} />
            </div>
            <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
              <div>
                <dt className="inline">Started </dt>
                <dd className="inline font-mono text-text-body">{formatDate(trace.created_at)}</dd>
              </div>
              <div>
                <dt className="inline">Model </dt>
                <dd className="inline font-mono text-text-body [overflow-wrap:anywhere]">{trace.model ?? "—"}</dd>
              </div>
              <div>
                <dt className="inline">Source </dt>
                <dd className="inline text-text-body">{trace.source}</dd>
              </div>
              <div>
                <dt className="inline">Papers </dt>
                <dd className="inline text-text-body">{trace.document_ids ? `${trace.document_ids.length} selected` : "All"}</dd>
              </div>
            </dl>
          </div>
          <div className="flex flex-wrap gap-2">
            <CopyIdButton id={trace.id} />
            {trace.langsmith_url && (
              <a
                href={trace.langsmith_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-border bg-card px-3 text-[13px] font-medium text-ink hover:border-[#C9C9C2] hover:bg-[#FAFAF7]"
              >
                Open in LangSmith
                <span aria-hidden="true">↗</span>
              </a>
            )}
          </div>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-b-[16px] border-t border-border bg-border sm:grid-cols-3 xl:grid-cols-6">
        {kpis.map((k) => (
          <div key={k.label} className="bg-card px-5 py-3">
            <dt className="text-[11px] font-medium uppercase tracking-wider text-text-muted">{k.label}</dt>
            <dd className={`mt-1 font-mono text-lg font-semibold ${k.warn ? "text-[#C8291D]" : "text-ink"}`}>
              {k.value}
              {k.note && <span className="ml-1.5 font-body text-xs font-normal text-text-muted">{k.note}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ---------------- summary tab (per-stage view) ---------------- */

const STAGES = [
  { key: "retrieve", label: "Retrieve", bar: "bg-ink" },
  { key: "rerank", label: "Rerank", bar: "bg-lime" },
  { key: "llm", label: "LLM", bar: "bg-[#6B6B66]" },
] as const;

function StageBar({ trace }: { trace: TraceDetail }) {
  const total = trace.total_ms ?? 0;
  const parts = STAGES.map((s) => ({ ...s, ms: trace.timings[s.key] ?? 0 }));
  const other = Math.max(0, total - parts.reduce((sum, p) => sum + p.ms, 0));
  const pct = (ms: number) => (total > 0 ? Math.round((ms / total) * 100) : 0);
  return (
    <section aria-labelledby="stage-heading" className={`${panel} p-5`}>
      <h3 id="stage-heading" className="text-sm font-semibold text-ink">
        Time per stage
      </h3>
      <div aria-hidden="true" className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-chip-muted">
        {parts.map((p) => (p.ms > 0 ? <div key={p.key} className={p.bar} style={{ width: `${pct(p.ms)}%` }} /> : null))}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {[...parts, { key: "other", label: "Other", bar: "bg-chip-muted", ms: other }].map((p) => (
          <li key={p.key} className="flex items-start gap-2">
            <span aria-hidden="true" className={`mt-1 h-3 w-3 shrink-0 rounded-sm ${p.bar}`} />
            <span>
              <span className="font-semibold text-ink">{p.label}</span>
              <br />
              <span className="font-mono text-xs text-text-muted">
                {formatDuration(p.ms)} · {pct(p.ms)}%
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HitList({ hits }: { hits: TraceHit[] }) {
  return (
    <ol className="mt-3 flex flex-col gap-2 text-sm">
      {hits.map((h, i) => (
        <li key={i} className="rounded-row bg-thumb-bg px-3 py-2">
          <span className="font-semibold text-ink [overflow-wrap:anywhere]">
            {i + 1}. {where(h)}
          </span>
          <span className="mt-1 block text-xs text-text-muted line-clamp-2 [overflow-wrap:anywhere]">{h.snippet}</span>
        </li>
      ))}
    </ol>
  );
}

const RETRIEVERS = [
  { key: "vector", label: "Vector search" },
  { key: "bm25", label: "BM25 keyword" },
  { key: "merged", label: "Merged (ensemble)" },
] as const;

function RetrievalCard({ trace }: { trace: TraceDetail }) {
  const present = RETRIEVERS.filter((r) => trace.retrieval[r.key]);
  return (
    <section aria-labelledby="retrieval-heading" className={`${panel} p-5`}>
      <h3 id="retrieval-heading" className="text-sm font-semibold text-ink">
        Retrieval
      </h3>
      {present.length === 0 ? (
        <p className="mt-2 text-sm text-text-muted">No retrieval was recorded for this question.</p>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {present.map((r) => {
            const hits = trace.retrieval[r.key] ?? [];
            return (
              <details key={r.key} className="rounded-[10px] border border-border px-4 py-3">
                <summary className="cursor-pointer text-sm font-semibold text-ink">
                  {r.label} · {hits.length} {hits.length === 1 ? "hit" : "hits"}
                </summary>
                <HitList hits={hits} />
              </details>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RerankTable({ rows }: { rows: RerankRow[] }) {
  return (
    <section aria-labelledby="rerank-heading" className={`${panel} p-5`}>
      <h3 id="rerank-heading" className="text-sm font-semibold text-ink">
        Rerank scores
      </h3>
      <p className="mt-1 text-sm text-text-muted">All candidates, best first. Highlighted rows were sent to the LLM.</p>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">No rerank scores were recorded.</p>
      ) : (
        <div className="mt-3 max-w-full overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-text-muted">
                <th scope="col" className="py-2 pr-3 font-semibold">#</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Score</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Sent to LLM</th>
                <th scope="col" className="py-2 font-semibold">Chunk</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.rank} className={`border-b border-border align-top last:border-0 ${r.kept ? "bg-[#F8FCEC]" : ""}`}>
                  <td className="py-2 pr-3 font-mono">{r.rank}</td>
                  <td className="py-2 pr-3 font-mono font-semibold text-ink">{r.score.toFixed(4)}</td>
                  <td className="py-2 pr-3">{r.kept ? "Yes" : "No"}</td>
                  <td className="py-2">
                    <span className="font-medium text-ink [overflow-wrap:anywhere]">{where(r)}</span>
                    <span className="mt-0.5 block text-xs text-text-muted line-clamp-2 [overflow-wrap:anywhere]">{r.snippet}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SummaryView({ trace }: { trace: TraceDetail }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {trace.error && (
        <div role="alert" className="rounded-[16px] border border-[#F1C4C0] bg-[#FDF1F0] p-4 text-sm text-[#C8291D]">
          <p className="font-semibold">This question failed</p>
          <p className="mt-1 break-words font-mono text-xs">{trace.error}</p>
        </div>
      )}
      <StageBar trace={trace} />
      <RetrievalCard trace={trace} />
      <RerankTable rows={trace.rerank} />
      <section aria-labelledby="prompt-heading" className={`${panel} p-5`}>
        <h3 id="prompt-heading" className="text-sm font-semibold text-ink">
          Prompt and answer
        </h3>
        <details className="mt-3 rounded-[10px] border border-border px-4 py-3">
          <summary className="cursor-pointer text-sm font-semibold text-ink">
            Prompt sent to the LLM ({(trace.prompt ?? "").length.toLocaleString()} characters)
          </summary>
          <pre className="mt-3 max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-[10px] bg-thumb-bg p-4 font-mono text-xs text-text-body">
            {trace.prompt ?? "Not recorded (the question failed before the prompt was built)."}
          </pre>
        </details>
        {trace.answer && (
          <div className="answer-md mt-4 text-[15px] leading-[1.65] text-text-body">
            <ReactMarkdown>{trace.answer}</ReactMarkdown>
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------------- page ---------------- */

const VIEWS = [
  { key: "timeline", label: "Timeline" },
  { key: "summary", label: "Summary" },
] as const;
type View = (typeof VIEWS)[number]["key"];

export default function TracesPage({ selectedId }: { selectedId: string | null }) {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("");
  const [days, setDays] = useState("");
  const [sort, setSort] = useState<TraceSort>("newest");
  const [view, setView] = useState<View>("timeline");

  // wait for a pause in typing before searching
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const params: TraceListParams = {
    limit: 100,
    sort,
    ...(status ? { status } : {}),
    ...(days ? { days: Number(days) } : {}),
    ...(q ? { q } : {}),
  };
  const list = useQuery({
    queryKey: ["traces", params],
    queryFn: () => getTraces(params),
    placeholderData: keepPreviousData,
  });
  const traces = list.data?.traces ?? [];
  const activeId = selectedId ?? traces[0]?.id ?? null;

  const detail = useQuery({
    queryKey: ["trace", activeId],
    queryFn: () => getTrace(activeId!),
    enabled: !!activeId,
  });

  const noTracesAtAll = list.isSuccess && list.data.total === 0 && !q && !status && !days;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold leading-tight sm:text-[32px]">Traces</h1>
          <p className="mt-1 text-sm text-text-muted">
            The full lifecycle of every ScholarRAG question: each step, when it started and how long it took.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void list.refetch();
            if (activeId) void detail.refetch();
          }}
          className="inline-flex h-9 items-center rounded-[10px] border border-border bg-card px-4 text-[13px] font-semibold text-ink hover:border-ink"
        >
          {list.isFetching ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {noTracesAtAll ? (
        <div className={`${panel} p-8`}>
          <h2 className="text-xl font-semibold">No traces yet</h2>
          <p className="mt-2 text-text-muted">Ask a question and it will appear here with every step and its timing.</p>
          <a href="#ask" className="mt-4 inline-block rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white">
            Ask a question
          </a>
        </div>
      ) : (
        <div className="grid items-start gap-4 bento:grid-cols-[320px_minmax(0,1fr)]">
          <TraceListPanel
            traces={traces}
            total={list.data?.total ?? null}
            selectedId={activeId}
            search={search}
            onSearch={setSearch}
            status={status}
            onStatus={setStatus}
            days={days}
            onDays={setDays}
            sort={sort}
            onSort={setSort}
            loading={list.isPending}
            error={list.isError ? list.error.message : null}
          />

          <div className="flex min-w-0 flex-col gap-4">
            {!activeId && <p className={`${panel} p-6 text-sm text-text-muted`}>Pick a question to see its timeline.</p>}
            {activeId && detail.isPending && <p className={`${panel} p-6 text-sm text-text-muted`}>Loading trace…</p>}
            {detail.isError && (
              <p role="alert" className={`${panel} p-6 text-sm text-[#C8291D]`}>
                Couldn't load this trace: {detail.error.message}
              </p>
            )}
            {detail.data && (
              <>
                <TraceHeader trace={detail.data} />
                <div role="tablist" aria-label="Trace view" className="flex gap-0.5 self-start rounded-[10px] border border-border bg-card p-0.5">
                  {VIEWS.map((v) => (
                    <button
                      key={v.key}
                      id={`trace-tab-${v.key}`}
                      type="button"
                      role="tab"
                      aria-selected={view === v.key}
                      aria-controls="trace-panel"
                      tabIndex={view === v.key ? 0 : -1}
                      onClick={() => setView(v.key)}
                      onKeyDown={(e) => {
                        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                        const next: View = view === "timeline" ? "summary" : "timeline";
                        setView(next);
                        requestAnimationFrame(() => document.getElementById(`trace-tab-${next}`)?.focus());
                      }}
                      className={`h-8 rounded-[8px] px-4 text-[13px] font-semibold ${
                        view === v.key ? "bg-ink text-white" : "text-text-muted hover:text-ink"
                      }`}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
                <div id="trace-panel" role="tabpanel" aria-labelledby={`trace-tab-${view}`}>
                  {view === "timeline" ? <TraceTimeline trace={detail.data} /> : <SummaryView trace={detail.data} />}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
