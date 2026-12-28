"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useMemo } from "react";
import type { Note, Notebook, Tag } from "@/lib/model";
import { asTree } from "@/lib/notebook-move";
import { useDb } from "../app-provider";

export interface NotesData {
  notes: Note[];
  notebooks: Notebook[];
  tags: Tag[];
  /** note id -> tag ids */
  tagsByNote: Map<string, string[]>;
  notebookById: Map<string, Notebook>;
  tagById: Map<string, Tag>;
  loaded: boolean;
}

/** Live view of everything the notes screens need, from IndexedDB. */
export function useNotesData(): NotesData {
  const db = useDb();
  const raw = useLiveQuery(
    async () => {
      const [notes, notebooks, tags, links] = await Promise.all([
        db.notes.toArray(),
        db.notebooks.filter((n) => n.deletedAt === null).toArray(),
        db.tags.filter((t) => t.deletedAt === null).toArray(),
        db.noteTags.filter((l) => l.deletedAt === null).toArray(),
      ]);
      return { notes, notebooks, tags, links };
    },
    [db],
  );

  return useMemo(() => {
    const tagById = new Map((raw?.tags ?? []).map((t) => [t.id, t]));
    const tagsByNote = new Map<string, string[]>();
    for (const l of raw?.links ?? []) {
      if (!tagById.has(l.tagId)) continue;
      tagsByNote.set(l.noteId, [...(tagsByNote.get(l.noteId) ?? []), l.tagId]);
    }
    const notebooks = asTree(raw?.notebooks ?? []).sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    );
    return {
      notes: raw?.notes ?? [],
      notebooks,
      tags: [...(raw?.tags ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
      tagsByNote,
      notebookById: new Map(notebooks.map((n) => [n.id, n])),
      tagById,
      loaded: raw !== undefined,
    };
  }, [raw]);
}
