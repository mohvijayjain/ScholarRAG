import type { Source } from "./types";

/** "attention_is_all_you_need.pdf" -> "attention_is_all_you_need" */
export function displayName(filename: string | null | undefined): string {
  if (!filename) return "—";
  return filename.replace(/\.pdf$/i, "");
}

export interface MergedSource extends Source {
  key: string;
}

/** Collapse chunks that point at the same paper + page, keeping first-seen order. */
export function mergeSources(sources: Source[]): MergedSource[] {
  const seen = new Map<string, MergedSource>();
  for (const s of sources) {
    const key = `${s.paper ?? ""}::${s.page ?? ""}`;
    if (!seen.has(key)) seen.set(key, { ...s, key });
  }
  return [...seen.values()];
}

export function uniquePaperCount(sources: Source[]): number {
  return new Set(sources.map((s) => s.paper).filter((p): p is string => !!p)).size;
}
