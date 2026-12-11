

import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { displayName } from "../format";
import type { RerankRow, TraceDetail, TraceHit, TraceSpan } from "../types";

/* Execution timeline for one question, like LangSmith's waterfall: the top span is
   the whole request, and every step below sits on the same time axis, starting at
   the moment it started and ending when it finished. */

interface ViewSpan extends TraceSpan {
  depth: number;
  ancestors: string[];
  hasChildren: boolean;
  dur: number;
}

const KINDS: Record<string, { label: string; short: string; color: string; darkText?: boolean }> = {
  chain: { label: "Chain", short: "CH", color: "#111111" },
  retriever: { label: "Retriever", short: "RT", color: "#3B3B37" },
  reranker: { label: "Reranker", short: "RR", color: "#B5E02A", darkText: true },
  prompt: { label: "Prompt", short: "PR", color: "#7CC4F2", darkText: true },
  llm: { label: "LLM", short: "LM", color: "#8A8A82" },
  wait: { label: "Wait", short: "··", color: "#BDBDB5", darkText: true },
};
const kindOf = (kind: string) => KINDS[kind] ?? KINDS.chain;
const ERROR_COLOR = "#D92D20";
const WAIT_FILL = "repeating-linear-gradient(135deg,#CFCFC8 0 3px,#EDEDE8 3px 6px)";

/* ---------------- time formatting ---------------- */

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

function formatOffset(ms: number): string {
  const s = ms / 1000;
  return `${Number.isInteger(s) ? s : s.toFixed(2)}s`;
}

function tickStep(total: number): number {
  for (const step of [100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 15000, 30000, 60000]) {
    if (total / step <= 10) return step;
  }
  return 120000;
}

/* ---------------- spans ---------------- */

const STAGE_KINDS: [string, string][] = [
  ["retrieve", "retriever"],
  ["rerank", "reranker"],
  ["llm", "llm"],
];

/** Spans saved with the trace; traces from before per-step timing get the
    three stage timings laid end to end (marked approximate). */
export function spansOf(trace: TraceDetail): { spans: TraceSpan[]; approximate: boolean } {
  if (trace.spans && trace.spans.length > 0) return { spans: trace.spans, approximate: false };

  const total = trace.total_ms ?? 0;
  const failed = trace.status !== "ok";
  const spans: TraceSpan[] = [
    { id: "root", parent: null, name: "ScholarRAG ask", kind: "chain", start_ms: 0, end_ms: total, status: trace.status, error: trace.error, attrs: {} },
  ];
  let cursor = 0;
  for (const [name, kind] of STAGE_KINDS) {
    const ms = trace.timings[name];
    if (ms == null) continue;
    // the gap before the LLM is prompt building, so the LLM stage ends the run
    const start = name === "llm" ? Math.max(cursor, total - ms) : cursor;
    spans.push({ id: name, parent: "root", name, kind, start_ms: start, end_ms: start + ms, status: "ok", error: null, attrs: {} });
    cursor = start + ms;
  }
  if (failed && spans.length > 1) spans[spans.length - 1].status = "error";
  return { spans, approximate: true };
}

function toTree(spans: TraceSpan[]): ViewSpan[] {
  const ids = new Set(spans.map((s) => s.id));
  const children = new Map<string, TraceSpan[]>();
  const roots: TraceSpan[] = [];
  for (const s of spans) {
    if (s.parent && ids.has(s.parent)) {
      const list = children.get(s.parent) ?? [];
      list.push(s);
      children.set(s.parent, list);
    } else {
      roots.push(s);
    }
  }
  const out: ViewSpan[] = [];
  const walk = (s: TraceSpan, depth: number, ancestors: string[]) => {
    const kids = [...(children.get(s.id) ?? [])].sort((a, b) => a.start_ms - b.start_ms);
    out.push({ ...s, depth, ancestors, hasChildren: kids.length > 0, dur: Math.max(0, s.end_ms - s.start_ms) });
    kids.forEach((k) => walk(k, depth + 1, [...ancestors, s.id]));
  };
  roots.forEach((r) => walk(r, 0, []));
  return out;
}

function spanLabel(s: TraceSpan): string {
  const attempt = s.attrs?.attempt;
  return typeof attempt === "number" ? `${s.name} #${attempt}` : s.name;
}

/* ---------------- small pieces ---------------- */

function KindIcon({ kind }: { kind: string }) {
  const k = kindOf(kind);
  return (
    <span
      aria-hidden="true"
      className="inline-grid h-[18px] w-[18px] shrink-0 place-items-center rounded font-mono text-[9px] font-semibold"
      style={{ background: k.color, color: k.darkText ? "#111" : "#fff" }}
    >
      {k.short}
    </span>
  );
}

function where(hit: { paper: string | null; page: number | null; section: string | null }): string {
  return `${displayName(hit.paper)} · p.${hit.page ?? "—"} · §${hit.section ?? "—"}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-5 first:mt-0">
      <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-text-muted">{title}</h4>
      {children}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-sm text-text-muted">{children}</p>;
}

function KeyValues({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[120px_minmax(0,1fr)] overflow-hidden rounded-[10px] border border-border text-[13px] sm:grid-cols-[160px_minmax(0,1fr)]">
      {rows.map(([k, v], i) => (
        <div key={k} className="contents">
          <dt className={`bg-[#FBFBF9] px-3 py-2 text-text-muted ${i < rows.length - 1 ? "border-b border-border" : ""}`}>{k}</dt>
          <dd className={`px-3 py-2 text-ink [overflow-wrap:anywhere] ${i < rows.length - 1 ? "border-b border-border" : ""}`}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function HitsTable({ hits }: { hits: TraceHit[] }) {
  if (hits.length === 0) return <Note>No chunks returned.</Note>;
  return (
    <div className="overflow-x-auto rounded-[10px] border border-border">
      <table className="w-full border-collapse text-left text-[13px]">
        <thead>
          <tr className="bg-[#FBFBF9] text-[11px] uppercase tracking-wider text-text-muted">
            <th scope="col" className="w-10 border-b border-border px-3 py-2 font-semibold">#</th>
            <th scope="col" className="border-b border-border px-3 py-2 font-semibold">Chunk</th>
          </tr>
        </thead>
        <tbody>
          {hits.map((h, i) => (
            <tr key={i} className="align-top">
              <td className="border-b border-[#EFEFEA] px-3 py-2 font-mono">{i + 1}</td>
              <td className="border-b border-[#EFEFEA] px-3 py-2">
                <span className="font-semibold text-ink [overflow-wrap:anywhere]">{where(h)}</span>
                <span className="mt-0.5 block text-xs text-text-muted line-clamp-2 [overflow-wrap:anywhere]">{h.snippet}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScoreTable({ rows }: { rows: RerankRow[] }) {
  if (rows.length === 0) return <Note>No rerank scores were recorded.</Note>;
  return (
    <div className="overflow-x-auto rounded-[10px] border border-border">
      <table className="w-full min-w-[480px] border-collapse text-left text-[13px]">
        <thead>
          <tr className="bg-[#FBFBF9] text-[11px] uppercase tracking-wider text-text-muted">
            <th scope="col" className="w-14 border-b border-border px-3 py-2 font-semibold">Rank</th>
            <th scope="col" className="w-20 border-b border-border px-3 py-2 font-semibold">Score</th>
            <th scope="col" className="w-16 border-b border-border px-3 py-2 font-semibold">Kept</th>
            <th scope="col" className="border-b border-border px-3 py-2 font-semibold">Chunk</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.rank} className={`align-top ${r.kept ? "bg-[#F8FCEC]" : ""}`}>
              <td className="border-b border-[#EFEFEA] px-3 py-2 font-mono">{r.rank}</td>
              <td className="border-b border-[#EFEFEA] px-3 py-2 font-mono font-semibold text-ink">{r.score.toFixed(4)}</td>
              <td className="border-b border-[#EFEFEA] px-3 py-2">{r.kept ? "Yes" : "—"}</td>
              <td className="border-b border-[#EFEFEA] px-3 py-2">
                <span className="font-semibold text-ink [overflow-wrap:anywhere]">{where(r)}</span>
                <span className="mt-0.5 block text-xs text-text-muted line-clamp-2 [overflow-wrap:anywhere]">{r.snippet}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Prompt({ text }: { text: string | null }) {
  if (!text) return <Note>Not recorded (the question failed before the prompt was built).</Note>;
  return (
    <pre className="max-h-[320px] overflow-auto whitespace-pre-wrap break-words rounded-[10px] border border-border bg-[#FBFBF9] p-3 font-mono text-xs leading-relaxed text-text-body">
      {text}
    </pre>
  );
}

function Answer({ text }: { text: string | null }) {
  if (!text) return <Note>No answer.</Note>;
  return (
    <div className="answer-md rounded-[10px] border border-border p-4 text-[15px] leading-[1.65] text-text-body">
      <ReactMarkdown>{text}</ReactMarkdown>
    </div>
  );
}

function ErrorBox({ text }: { text: string }) {
  return (
    <div role="alert" className="rounded-[10px] border border-[#F1C4C0] bg-[#FDF1F0] px-4 py-3 font-mono text-xs leading-relaxed text-[#C8291D] [overflow-wrap:anywhere]">
      {text}
    </div>
  );
}

/* ---------------- span detail: input / output / attributes ---------------- */

function inputOutput(trace: TraceDetail, s: ViewSpan): [ReactNode, ReactNode] {
  const query = <KeyValues rows={[["query", trace.question]]} />;
  const err = s.error ? <ErrorBox text={s.error} /> : null;
  if (s.id === "root") {
    return [
      <KeyValues
        rows={[
          ["question", trace.question],
          ["papers", trace.document_ids ? `${trace.document_ids.length} selected` : "All papers"],
        ]}
      />,
      trace.answer ? <Answer text={trace.answer} /> : <ErrorBox text={trace.error ?? "No answer."} />,
    ];
  }
  if (s.kind === "retriever") {
    const key = typeof s.attrs?.key === "string" ? s.attrs.key : null;
    const hits = key ? trace.retrieval[key] : (trace.retrieval.merged ?? trace.retrieval.vector);
    return [query, err ?? (hits ? <HitsTable hits={hits} /> : <Note>No hits were recorded for this step.</Note>)];
  }
  if (s.kind === "reranker") {
    return [<Note>{trace.rerank.length} candidate chunks, each scored against the question.</Note>, err ?? <ScoreTable rows={trace.rerank} />];
  }
  if (s.kind === "prompt") {
    return [<Note>The chunks kept by rerank, plus the question.</Note>, <Prompt text={trace.prompt} />];
  }
  if (s.kind === "wait") {
    const reason = s.attrs?.reason === "rate_limit" ? "rate limit (429)" : "connection error";
    return [<Note>The previous attempt failed: {reason}.</Note>, <Note>Waited {formatDuration(s.dur)} before trying again.</Note>];
  }
  if (s.kind === "llm" && typeof s.attrs?.attempt === "number") {
    return [<Note>Same prompt as llm_with_retry.</Note>, err ?? <Answer text={trace.answer} />];
  }
  if (s.kind === "llm") return [<Prompt text={trace.prompt} />, err ?? <Answer text={trace.answer} />];
  return [null, err ?? <Note>No output recorded.</Note>];
}

function formatValue(value: unknown): ReactNode {
  if (value == null) return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return <span className="font-mono">{String(value)}</span>;
  }
  return <span className="font-mono">{JSON.stringify(value)}</span>;
}

function SpanDetail({ trace, span, total }: { trace: TraceDetail; span: ViewSpan; total: number }) {
  const [tab, setTab] = useState<"io" | "attrs">("io");
  const failed = span.status !== "ok";
  const [input, output] = inputOutput(trace, span);
  const attrs: [string, ReactNode][] = [
    ["span id", <span className="font-mono">{span.id}</span>],
    ["type", kindOf(span.kind).label],
    ["start", <span className="font-mono">{formatOffset(span.start_ms)}</span>],
    ["end", <span className="font-mono">{formatOffset(span.end_ms)}</span>],
    ["duration", <span className="font-mono">{formatDuration(span.dur)}</span>],
    ["status", failed ? "error" : "ok"],
    ...Object.entries(span.attrs ?? {}).map(([k, v]) => [k.replace(/_/g, " "), formatValue(v)] as [string, ReactNode]),
  ];

  return (
    <section aria-labelledby="span-detail-heading" className="rounded-[16px] border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <KindIcon kind={span.kind} />
          <h3 id="span-detail-heading" className="min-w-0 break-words text-[15px] font-semibold text-ink">
            {spanLabel(span)}
          </h3>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              failed ? "bg-[#FDF1F0] text-[#C8291D]" : "bg-[#EEF6EA] text-[#2E7D32]"
            }`}
          >
            {failed ? "Error" : "Success"}
          </span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
          <span>
            Start <b className="font-mono text-ink">{formatOffset(span.start_ms)}</b>
          </span>
          <span>
            End <b className="font-mono text-ink">{formatOffset(span.end_ms)}</b>
          </span>
          <span>
            Duration <b className="font-mono text-ink">{formatDuration(span.dur)}</b>
          </span>
          <span>
            Share <b className="font-mono text-ink">{total > 0 ? Math.round((span.dur / total) * 100) : 0}%</b>
          </span>
        </div>
      </div>

      <div role="tablist" aria-label="Step details" className="flex border-b border-border px-5">
        {(
          [
            ["io", "Input / Output"],
            ["attrs", "Attributes"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px h-10 border-b-2 px-3 text-[13px] font-medium ${
              tab === key ? "border-ink text-ink" : "border-transparent text-text-muted hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="px-5 py-5">
        {tab === "io" ? (
          <>
            {input && <Section title="Input">{input}</Section>}
            <Section title={failed && span.id !== "root" ? "Error" : "Output"}>{output}</Section>
          </>
        ) : (
          <Section title="Attributes">
            <KeyValues rows={attrs} />
          </Section>
        )}
      </div>
    </section>
  );
}

/* ---------------- waterfall ---------------- */

function Bar({ span, total }: { span: ViewSpan; total: number }) {
  const k = kindOf(span.kind);
  const failed = span.status !== "ok";
  const left = (span.start_ms / total) * 100;
  const width = Math.max(0.25, Math.min(100 - left, (span.dur / total) * 100));
  const range = `${formatOffset(span.start_ms)} – ${formatOffset(span.end_ms)}`;
  const background = span.kind === "wait" ? WAIT_FILL : failed && span.id !== "root" ? ERROR_COLOR : k.color;

  let label: ReactNode = null;
  if (span.id !== "root") {
    const cls = "pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap font-mono text-[11px] font-medium";
    if (left + width <= 72) {
      label = <span className={`${cls} text-text-muted`} style={{ left: `calc(${left + width}% + 8px)` }}>{range}</span>;
    } else if (left >= 28) {
      label = <span className={`${cls} text-text-muted`} style={{ right: `calc(${100 - left}% + 8px)` }}>{range}</span>;
    } else {
      label = (
        <span className={cls} style={{ left: `calc(${left}% + 8px)`, color: k.darkText ? "#111" : "#fff" }}>
          {range}
        </span>
      );
    }
  }

  return (
    <>
      <span
        className={`absolute top-1/2 h-3.5 min-w-[2px] -translate-y-1/2 rounded-[3px] ${span.kind === "wait" ? "border border-[#CFCFC8]" : ""}`}
        style={{ left: `${left}%`, width: `${width}%`, background }}
      />
      <span className="max-sm:hidden">{label}</span>
    </>
  );
}

export default function TraceTimeline({ trace }: { trace: TraceDetail }) {
  const { spans, approximate } = useMemo(() => spansOf(trace), [trace]);
  const tree = useMemo(() => toTree(spans), [spans]);
  const [selectedId, setSelectedId] = useState("root");
  const [folded, setFolded] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setSelectedId("root");
    setFolded(new Set());
  }, [trace.id]);

  const total = Math.max(trace.total_ms ?? 0, ...spans.map((s) => s.end_ms), 1);
  const visible = tree.filter((s) => !s.ancestors.some((a) => folded.has(a)));
  const selected = tree.find((s) => s.id === selectedId) ?? tree[0];
  const kinds = [...new Set(tree.map((s) => s.kind))];

  const step = tickStep(total);
  const ticks: number[] = [];
  for (let v = 0; v < total - step * 0.4; v += step) ticks.push(v);

  const toggle = (id: string) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const select = (id: string, focus = false) => {
    setSelectedId(id);
    if (focus) requestAnimationFrame(() => document.getElementById(`span-row-${id}`)?.focus());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const i = visible.findIndex((s) => s.id === selected?.id);
    const current = visible[i];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = visible[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) select(next.id, true);
    } else if (e.key === "ArrowLeft" && current?.hasChildren && !folded.has(current.id)) {
      toggle(current.id);
    } else if (e.key === "ArrowRight" && current?.hasChildren && folded.has(current.id)) {
      toggle(current.id);
    }
  };

  if (!selected) return null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section aria-labelledby="timeline-heading" className="rounded-[16px] border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <h3 id="timeline-heading" className="text-sm font-semibold text-ink">
            Execution timeline
          </h3>
          <ul className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-text-muted">
            {kinds.map((kind) => (
              <li key={kind} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ background: kind === "wait" ? WAIT_FILL : kindOf(kind).color }}
                />
                {kindOf(kind).label}
              </li>
            ))}
          </ul>
        </div>

        <div className="relative">
          <div
            aria-hidden="true"
            className="grid h-8 grid-cols-[minmax(0,1fr)_64px] items-center border-b border-l-[3px] border-border border-l-transparent text-[11px] text-text-muted sm:grid-cols-[240px_76px_minmax(0,1fr)]"
          >
            <span className="pl-5 font-medium uppercase tracking-wider">Step</span>
            <span className="pr-3 text-right font-medium uppercase tracking-wider">Time</span>
            <span className="relative mr-5 hidden h-full sm:block">
              {ticks.map((v, i) => (
                <span
                  key={v}
                  className={`absolute top-[9px] whitespace-nowrap font-mono ${i === 0 ? "" : "-translate-x-1/2"}`}
                  style={{ left: `${(v / total) * 100}%` }}
                >
                  {formatOffset(v)}
                </span>
              ))}
              <span className="absolute right-0 top-[9px] whitespace-nowrap font-mono font-semibold text-ink">
                {formatOffset(total)}
              </span>
            </span>
          </div>

          {/* one vertical line per tick, behind the bars */}
          <div aria-hidden="true" className="pointer-events-none absolute bottom-0 left-[319px] right-5 top-8 hidden sm:block">
            {ticks.slice(1).map((v) => (
              <span key={v} className="absolute inset-y-0 w-px bg-[#EFEFEA]" style={{ left: `${(v / total) * 100}%` }} />
            ))}
          </div>

          <ul role="tree" aria-label="Steps over time" className="relative py-1" onKeyDown={onKeyDown}>
            {visible.map((s) => {
              const active = s.id === selected.id;
              const failed = s.status !== "ok";
              return (
                <li
                  key={s.id}
                  id={`span-row-${s.id}`}
                  role="treeitem"
                  aria-level={s.depth + 1}
                  aria-selected={active}
                  aria-expanded={s.hasChildren ? !folded.has(s.id) : undefined}
                  tabIndex={active ? 0 : -1}
                  onClick={() => select(s.id)}
                  className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_64px] items-center border-l-[3px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink sm:min-h-[34px] sm:grid-cols-[240px_76px_minmax(0,1fr)] ${
                    active ? "border-[#8DB31A] bg-[#F3F9E1]" : "border-transparent hover:bg-[#FAFAF7]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 py-1.5 pr-2" style={{ paddingLeft: 14 + s.depth * 16 }}>
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={`${folded.has(s.id) ? "Show" : "Hide"} the steps inside ${spanLabel(s)}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggle(s.id);
                      }}
                      className={`inline-grid h-[18px] w-[18px] shrink-0 place-items-center rounded text-text-muted hover:bg-chip-muted ${
                        s.hasChildren ? "" : "invisible"
                      }`}
                    >
                      <svg
                        viewBox="0 0 10 10"
                        aria-hidden="true"
                        className={`h-2.5 w-2.5 transition-transform ${folded.has(s.id) ? "-rotate-90" : ""}`}
                      >
                        <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                      </svg>
                    </button>
                    <KindIcon kind={s.kind} />
                    <span className="truncate text-[13px] font-medium text-ink">{spanLabel(s)}</span>
                    {failed && s.id !== "root" && (
                      <span className="shrink-0 rounded border border-[#F1C4C0] px-1 text-[10px] font-semibold text-[#C8291D]">
                        ERR
                      </span>
                    )}
                  </span>
                  <span className="pr-3 text-right font-mono text-xs text-ink">{formatDuration(s.dur)}</span>
                  <span
                    aria-label={`${spanLabel(s)} ran from ${formatOffset(s.start_ms)} to ${formatOffset(s.end_ms)}`}
                    className="relative col-span-2 mx-5 mb-1.5 h-5 sm:col-span-1 sm:mb-0 sm:ml-0 sm:h-[34px]"
                  >
                    <Bar span={s} total={total} />
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <p className="border-t border-border px-5 py-3 text-xs text-text-muted">
          {approximate
            ? "This trace was saved before per-step timing existed: only retrieve, rerank and LLM were timed, laid end to end. New questions show every step."
            : "One time axis: the top bar is the whole question, and every step below starts when it started and ends when it finished. Striped bars are waits between LLM retries."}{" "}
          <span className="max-sm:hidden">Use ↑ ↓ to move between steps and ← → to fold them.</span>
        </p>
      </section>

      <SpanDetail key={`${trace.id}:${selected.id}`} trace={trace} span={selected} total={total} />
    </div>
  );
}
