"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { SearchIndex, bookmarkDoc, cardDoc, noteDoc, type SearchDoc } from "@/lib/search/index";
import { useDb } from "./app-provider";

const SearchContext = createContext<{ index: SearchIndex; version: unknown; ready: boolean } | null>(null);

/**
 * Keeps an in-memory full-text index in step with the local database.
 * Only changed documents are re-indexed on each update.
 */
export function SearchProvider({ children }: { children: ReactNode }) {
  const db = useDb();
  const [index] = useState(() => new SearchIndex());

  const docs = useLiveQuery(async () => {
    const [notes, tags, links, bookmarks, cards] = await Promise.all([
      db.notes.filter((n) => n.deletedAt === null).toArray(),
      db.tags.filter((t) => t.deletedAt === null).toArray(),
      db.noteTags.filter((l) => l.deletedAt === null).toArray(),
      db.bookmarks.filter((b) => b.deletedAt === null).toArray(),
      db.cards.filter((c) => c.deletedAt === null).toArray(),
    ]);
    const tagName = new Map(tags.map((t) => [t.id, t.name]));
    const byNote = new Map<string, string[]>();
    for (const l of links) {
      const name = tagName.get(l.tagId);
      if (name) byNote.set(l.noteId, [...(byNote.get(l.noteId) ?? []), name]);
    }
    const out: SearchDoc[] = [
      ...notes.map((n) => {
        const names = (byNote.get(n.id) ?? []).sort();
        return index.reuse(`note:${n.id}`, n.updatedAt, names, () => noteDoc(n, names));
      }),
      ...bookmarks.map(bookmarkDoc),
      ...cards.map((c) => index.reuse(`card:${c.id}`, c.updatedAt, [], () => cardDoc(c))),
    ];
    return out;
  }, [db, index]);

  // Re-index whenever the query result changes; `version` lets consumers re-run searches.
  // `version` changes identity whenever the index changes.
  const value = useMemo(() => {
    if (docs) index.sync(docs);
    return { index, version: docs ?? null, ready: docs !== undefined };
  }, [docs, index]);

  return <SearchContext.Provider value={value}>{children}</SearchContext.Provider>;
}

export function useSearch() {
  const ctx = useContext(SearchContext);
  if (!ctx) throw new Error("useSearch must be used inside <SearchProvider>");
  return ctx;
}
