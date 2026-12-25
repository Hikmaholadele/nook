import MiniSearch, { type SearchResult as MiniResult } from "minisearch";
import type { Bookmark, Card, Note } from "../model";
import { displayTitle, stripMarkdown } from "../text";

/**
 * Full-text search over notes, bookmarks and flashcards.
 *
 * The index lives in the browser and is built from the local database, so
 * search is instant and works offline. It supports prefix matching ("photo"
 * finds "photosynthesis"), typo tolerance, and boosts title matches.
 * Filters (notebook, tag, kind) are applied on the indexed metadata.
 */

export type SearchKind = "note" | "bookmark" | "card";

export interface SearchDoc {
  /** `${kind}:${id}` */
  key: string;
  kind: SearchKind;
  id: string;
  title: string;
  body: string;
  tags: string[];
  notebookId: string | null;
  updatedAt: number;
}

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  score: number;
  /** Words from the query that matched, for highlighting. */
  terms: string[];
  snippet: string;
  updatedAt: number;
}

export interface SearchFilters {
  kinds?: SearchKind[];
  notebookId?: string;
  tag?: string;
}

export function noteDoc(note: Note, tagNames: string[]): SearchDoc {
  return {
    key: `note:${note.id}`,
    kind: "note",
    id: note.id,
    title: displayTitle(note.title, note.content),
    body: stripMarkdown(note.content),
    tags: tagNames,
    notebookId: note.notebookId,
    updatedAt: note.updatedAt,
  };
}

export function bookmarkDoc(b: Bookmark): SearchDoc {
  return {
    key: `bookmark:${b.id}`,
    kind: "bookmark",
    id: b.id,
    title: b.title || b.url,
    body: `${b.description}\n${b.url}`,
    tags: b.tags,
    notebookId: b.notebookId,
    updatedAt: b.updatedAt,
  };
}

export function cardDoc(c: Card): SearchDoc {
  return {
    key: `card:${c.id}`,
    kind: "card",
    id: c.id,
    title: stripMarkdown(c.front).slice(0, 120),
    body: stripMarkdown(`${c.front}\n${c.back}`),
    tags: [],
    notebookId: null,
    updatedAt: c.updatedAt,
  };
}

const isCurrent = (doc: SearchDoc, updatedAt: number, tags: string[]) =>
  doc.updatedAt === updatedAt && doc.tags.join() === tags.join();

export class SearchIndex {
  private index: MiniSearch<SearchDoc>;
  private docs = new Map<string, SearchDoc>();

  constructor() {
    this.index = new MiniSearch<SearchDoc>({
      idField: "key",
      fields: ["title", "body", "tagText"],
      storeFields: ["key"],
      extractField: (doc, field) =>
        field === "tagText" ? doc.tags.join(" ") : (doc[field as keyof SearchDoc] as string),
      searchOptions: {
        boost: { title: 3, tagText: 2 },
        prefix: true,
        fuzzy: (term) => (term.length > 4 ? 0.2 : false),
        combineWith: "AND",
      },
    });
  }

  get size(): number {
    return this.docs.size;
  }

  /**
   * The indexed document if it is still current, else a new one. Preparing a
   * document means reading its Markdown, which is slow for thousands of notes.
   */
  reuse(key: string, updatedAt: number, tags: string[], build: () => SearchDoc): SearchDoc {
    const doc = this.docs.get(key);
    return doc && isCurrent(doc, updatedAt, tags) ? doc : build();
  }

  /** Adds or replaces documents. */
  upsert(docs: SearchDoc[]): void {
    for (const doc of docs) {
      if (this.docs.has(doc.key)) this.index.discard(doc.key);
      this.docs.set(doc.key, doc);
      this.index.add(doc);
    }
  }

  remove(keys: string[]): void {
    for (const key of keys) {
      if (!this.docs.has(key)) continue;
      this.index.discard(key);
      this.docs.delete(key);
    }
  }

  /** Replaces the whole index contents, touching only what changed. */
  sync(docs: SearchDoc[]): void {
    const next = new Map(docs.map((d) => [d.key, d]));
    this.remove([...this.docs.keys()].filter((k) => !next.has(k)));
    this.upsert(
      docs.filter((d) => {
        const prev = this.docs.get(d.key);
        return !prev || !isCurrent(prev, d.updatedAt, d.tags);
      }),
    );
  }

  search(query: string, filters: SearchFilters = {}, limit = 50): SearchHit[] {
    const q = query.trim();
    if (!q) return [];
    const filter = (r: MiniResult) => {
      const doc = this.docs.get(r.id as string);
      if (!doc) return false;
      if (filters.kinds && !filters.kinds.includes(doc.kind)) return false;
      if (filters.notebookId && doc.notebookId !== filters.notebookId) return false;
      if (filters.tag && !doc.tags.some((t) => t.toLowerCase() === filters.tag!.toLowerCase())) return false;
      return true;
    };
    let results = this.index.search(q, { filter });
    // Fall back to OR matching when every word together finds nothing.
    if (results.length === 0) results = this.index.search(q, { filter, combineWith: "OR" });

    return results.slice(0, limit).map((r) => {
      const doc = this.docs.get(r.id as string)!;
      return {
        kind: doc.kind,
        id: doc.id,
        title: doc.title,
        score: r.score,
        terms: r.terms,
        snippet: makeSnippet(doc.body, r.terms),
        updatedAt: doc.updatedAt,
      };
    });
  }

  /** Autocomplete suggestions for a partial query. */
  suggest(query: string, limit = 5): string[] {
    if (!query.trim()) return [];
    return this.index.autoSuggest(query, { prefix: true, fuzzy: 0.2 }).slice(0, limit).map((s) => s.suggestion);
  }
}

/** Picks the part of the text around the first matching term. */
export function makeSnippet(text: string, terms: string[], length = 180): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const lower = flat.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const i = lower.indexOf(term.toLowerCase());
    if (i !== -1 && (at === -1 || i < at)) at = i;
  }
  if (at === -1 || flat.length <= length) {
    return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
  }
  const start = Math.max(0, at - Math.floor(length / 3));
  const end = Math.min(flat.length, start + length);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`;
}
