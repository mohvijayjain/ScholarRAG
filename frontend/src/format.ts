import type { Source } from "./types";

/** "attention_is_all_you_need.pdf" -> "attention_is_all_you_need" */
export function displayName(filename: string | null | undefined): string {
  if (!filename) return "—";
  return filename.replace(/\.pdf$/i, "");
}

export interface MergedSource {
  key: string;
  paper: string | null;
  page: number | null;
  /** Chunk numbers as the answer cites them: [1] is sources[0]. */
  numbers: number[];
  /** Distinct sections of the merged chunks, in order. */
  sections: string[];
}

/**
 * Collapse chunks that point at the same paper + page, keeping first-seen order.
 * Each card keeps the original chunk numbers, so [3] in the answer still points
 * at the card labelled 3 even when chunks 1 and 2 were merged.
 */
export function mergeSources(sources: Source[]): MergedSource[] {
  const seen = new Map<string, MergedSource>();
  sources.forEach((s, i) => {
    const key = `${s.paper ?? ""}::${s.page ?? ""}`;
    let card = seen.get(key);
    if (!card) {
      card = { key, paper: s.paper, page: s.page, numbers: [], sections: [] };
      seen.set(key, card);
    }
    card.numbers.push(i + 1);
    if (s.section && !card.sections.includes(s.section)) card.sections.push(s.section);
  });
  return [...seen.values()];
}

export function uniquePaperCount(sources: Source[]): number {
  return new Set(sources.map((s) => s.paper).filter((p): p is string => !!p)).size;
}
