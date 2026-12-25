/** Text helpers for Markdown notes. */

/**
 * Converts Markdown to plain text for search indexing and previews. It is not
 * a full Markdown parser; it removes syntax well enough that words match.
 */
export function stripMarkdown(md: string): string {
  return md
    .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1") // fenced code: keep the code
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1") // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links
    .replace(/\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_m, target, _p, label) => label ?? target) // wiki links
    .replace(/^\s{0,3}#{1,6}\s+/gm, "") // headings
    .replace(/^\s{0,3}>\s?/gm, "") // blockquotes
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, "") // task items
    .replace(/^\s*([-*+]|\d+\.)\s+/gm, "") // list markers
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/^\s*([-*_]\s*){3,}$/gm, "") // horizontal rules
    .replace(/\|/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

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

/** Titles referenced with [[wiki links]] in a note. */
export function wikiLinks(md: string): string[] {
  const out = new Set<string>();
  for (const m of md.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)) out.add(m[1].trim());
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
