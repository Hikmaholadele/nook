/** Text helpers for Markdown notes. */

import { CODE_OR_ESCAPE } from "./markdown/code";

// Text that is not Markdown syntax even if it looks like it: fenced code [1], inline code [2] and
// characters after a backslash [3]. A stray \uE000 is included because it stands for these below.
const LITERAL = /```[^\n`]*\n([\s\S]*?)```|`([^`]+)`|\\([!-/:-@[-`{-~])|\uE000/g;
// [[target]] or [[target|label]] on one line. No part runs into the next link: with many unfinished
// ones, each would be read to the end of the line.
const WIKI_LINK_SOURCE = String.raw`\[\[((?:(?!\[\[)[^\]|\n])+)(?:\|((?:(?!\[\[)[^\]\n])+))?\]\]`;
const WIKI_LINK = new RegExp(WIKI_LINK_SOURCE, "g");
const WIKI_LINK_OR_CODE = new RegExp(`${CODE_OR_ESCAPE}|${WIKI_LINK_SOURCE}`, "gm");
/** The part of a link after its text: a path, in which brackets come in pairs. */
const LINK_PATH = String.raw`\((?:[^()]|\([^()]*\))*\)`;
const IMAGE = new RegExp(String.raw`!\[([^[\]]*)\]${LINK_PATH}`, "g");
const LINK = new RegExp(String.raw`\[([^[\]]+)\]${LINK_PATH}`, "g");

/**
 * Converts Markdown to plain text for search indexing and previews. It is not
 * a full Markdown parser; it removes syntax well enough that words match.
 */
export function stripMarkdown(md: string): string {
  // Set aside, so that `user_id` and 2 \* 3 are not read as emphasis.
  const literals: string[] = [];
  const text = md.replace(LITERAL, (all, fenced?: string, inline?: string, escaped?: string) => {
    literals.push(fenced ?? inline ?? escaped ?? all);
    return `\uE000${literals.length - 1}\uE000`;
  });
  return stripEmphasis(
    text
      .replace(IMAGE, "$1")
      .replace(LINK, "$1")
      .replace(WIKI_LINK, (_m, target: string, label?: string) => label ?? target)
      .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, "") // horizontal rules
      .replace(/^(?:[ \t]{0,3}>[ \t]?)+/gm, "") // blockquotes
      .replace(/^[ \t]{0,3}#{1,6}(?:[ \t]+|$)/gm, "") // headings
      .replace(/^[ \t]*(?:[-*+]|\d+\.)(?:[ \t]+\[[ xX]\])?(?:[ \t]+|$)/gm, ""), // list markers and tasks
  )
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/\|/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\uE000(\d+)\uE000/g, (_m, i: string) => literals[Number(i)])
    .trim();
}

/**
 * Removes the * and _ around emphasised text and keeps all others: in 2 * 3,
 * and in snake_case names. As in Markdown, a marker opens before a word and
 * closes after one, and _ does neither inside a word. Pairs are found within
 * a line.
 */
function stripEmphasis(text: string): string {
  const runs = [...text.matchAll(/\*+|_+|\n/g)].map((m) => ({ at: m.index, mark: m[0], left: m[0].length }));
  /** Markers not closed yet, the last one at the end. */
  const open: Record<string, typeof runs> = { "*": [], _: [] };
  for (const run of runs) {
    const kind = run.mark[0];
    if (kind === "\n") {
      open["*"] = [];
      open._ = [];
      continue;
    }
    const before = text[run.at - 1] ?? " ";
    const after = text[run.at + run.mark.length] ?? " ";
    if (/\S/.test(before) && !(kind === "_" && WORD_CHARACTER.test(after))) {
      for (let opener = open[kind].at(-1); opener && run.left > 0; opener = open[kind].at(-1)) {
        const pairs = Math.min(run.left, opener.left);
        run.left -= pairs;
        opener.left -= pairs;
        if (opener.left === 0) open[kind].pop();
      }
    }
    if (run.left > 0 && /\S/.test(after) && !(kind === "_" && WORD_CHARACTER.test(before))) open[kind].push(run);
  }
  let out = "";
  let from = 0;
  for (const run of runs) {
    if (run.mark === "\n") continue;
    out += text.slice(from, run.at) + run.mark.slice(0, run.left);
    from = run.at + run.mark.length;
  }
  return out + text.slice(from);
}

const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/** A short plain-text excerpt of a note. */
export function excerpt(md: string, length = 160): string {
  const text = stripMarkdown(md).replace(/\s+/g, " ");
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
}

/** Title to show for a note: its title, else its first line, else "Untitled". */
export function displayTitle(title: string, content: string): string {
  if (title.trim()) return title.trim();
  const first = stripMarkdown(content).split("\n").find((l) => l.trim());
  return first ? first.slice(0, 80) : "Untitled";
}

/** "1 note", "3 notes". */
export function countNotes(n: number): string {
  return `${n} note${n === 1 ? "" : "s"}`;
}

export function wordCount(md: string): number {
  const text = stripMarkdown(md);
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

/**
 * Replaces [[target]] and [[target|label]] in a note. Code is left as it is:
 * `if [[ -f notes.txt ]]` is not a link.
 */
export function replaceWikiLinks(md: string, replace: (target: string, label: string) => string): string {
  if (!md.includes("[[")) return md;
  return md.replace(WIKI_LINK_OR_CODE, (whole, _fence, _ticks, target?: string, label?: string) => {
    if (target === undefined) return whole;
    // In a table the bar before the label is escaped: `[[Note\|label]]`.
    return label === undefined ? replace(target.trim(), target) : replace(target.replace(/\\$/, "").trim(), label);
  });
}

/** Titles referenced with [[wiki links]] in a note. */
export function wikiLinks(md: string): string[] {
  const out = new Set<string>();
  replaceWikiLinks(md, (target) => {
    out.add(target);
    return "";
  });
  return [...out];
}

// Made once: creating a formatter takes far longer than using it, and the
// notes list shows a date for every note.
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

/** Formats a timestamp relative to now: "just now", "5m ago", "3d ago", or a date. */
export function relativeTime(ts: number, now = Date.now()): string {
  const diff = now - ts;
  if (diff < 45_000) return "just now";
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return dateFormat.format(ts);
}

/** A filesystem-safe name for exports. */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|#\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || "Untitled";
}
