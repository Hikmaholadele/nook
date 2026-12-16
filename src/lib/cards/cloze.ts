/**
 * Cloze deletions: hide parts of a sentence and recall them.
 *
 *   The {{c1::mitochondria}} is the {{c2::powerhouse::role}} of the cell.
 *
 * Each distinct number becomes its own card. On a card, the deletions with
 * that number are hidden as `[…]` (or `[hint]` when a hint follows a second
 * `::`), and every other deletion is shown as plain text. The back shows the
 * whole text with the hidden parts in bold.
 *
 * Cards are stored as ordinary front/back cards, so review, search, sync and
 * backup handle them without special cases.
 */

import type { ExtractedCard } from "./extract";

const PATTERN = String.raw`\{\{c(\d+)::([\s\S]+?)(?:::([\s\S]+?))?\}\}`;
// Stateless (no `g` flag) for testing; the global copy is only used by
// matchAll/replace, which do not depend on its lastIndex between calls.
const CLOZE_ONE = new RegExp(PATTERN);
const CLOZE = new RegExp(PATTERN, "g");

export function hasCloze(text: string): boolean {
  return CLOZE_ONE.test(text);
}

/** Distinct cloze numbers in the text, ascending. */
export function clozeNumbers(text: string): number[] {
  const seen = new Set<number>();
  for (const m of text.matchAll(CLOZE)) seen.add(Number(m[1]));
  return [...seen].sort((a, b) => a - b);
}

/** One card per cloze number; empty when the text has no deletions. */
export function expandCloze(text: string): ExtractedCard[] {
  const source = text.trim();
  return clozeNumbers(source).map((n) => ({
    front: source.replace(CLOZE, (_m, num: string, answer: string, hint?: string) =>
      Number(num) === n ? `[${hint?.trim() || "…"}]` : answer,
    ),
    back: source.replace(CLOZE, (_m, num: string, answer: string) =>
      Number(num) === n ? `**${answer.trim()}**` : answer,
    ),
  }));
}
