import type { NookDB } from "./local/db";
import { save } from "./local/repo";
import { isPurged } from "./actions";
import { noteTagId, syncFields, type Note, type NoteTag } from "./model";

/**
 * Operations on several notes at once. Each one writes only the notes it
 * actually changes, in one transaction, and returns how to undo itself. An
 * undo puts back just the fields the operation touched, so edits made to the
 * notes in the meantime are kept.
 */
export interface BulkChange {
  /** Notes changed. */
  count: number;
  undo: () => Promise<void>;
}

type BulkFields = Pick<Note, "notebookId" | "pinned" | "archived" | "deletedAt">;

const UNCHANGED: BulkChange = { count: 0, undo: async () => {} };

async function patchNotes<K extends keyof BulkFields>(
  db: NookDB,
  noteIds: string[],
  field: K,
  value: Note[K],
  eligible: (n: Note) => boolean = (n) => n.deletedAt === null,
): Promise<BulkChange> {
  const before = await db.transaction("rw", db.notes, db.outbox, async () => {
    const notes = (await db.notes.bulkGet(noteIds)).filter(
      (n): n is Note => n !== undefined && eligible(n) && n[field] !== value,
    );
    if (notes.length) await save(db, "notes", notes.map((n) => ({ ...n, [field]: value })));
    return notes;
  });
  if (before.length === 0) return UNCHANGED;
  return {
    count: before.length,
    undo: () =>
      db.transaction("rw", db.notes, db.outbox, async () => {
        const now = await db.notes.bulkGet(before.map((n) => n.id));
        const restored = before.flatMap((old, i) => {
          const current = now[i];
          // Emptying the trash since then is final. A note that was already blank only looks emptied.
          const emptied = !current || (isPurged(current) && Boolean(old.title || old.content));
          return emptied ? [] : [{ ...current, [field]: old[field] }];
        });
        if (restored.length) await save(db, "notes", restored);
      }),
  };
}

/**
 * Files notes into a notebook (`null`: Unfiled). Notes already there, and
 * deleted notes, are left alone. Does nothing if the notebook is gone.
 */
export async function moveNotes(db: NookDB, noteIds: string[], notebookId: string | null): Promise<BulkChange> {
  if (notebookId !== null) {
    const target = await db.notebooks.get(notebookId);
    if (!target || target.deletedAt !== null) return UNCHANGED;
  }
  return patchNotes(db, noteIds, "notebookId", notebookId);
}

export function pinNotes(db: NookDB, noteIds: string[], pinned: boolean): Promise<BulkChange> {
  return patchNotes(db, noteIds, "pinned", pinned);
}

export function archiveNotes(db: NookDB, noteIds: string[], archived: boolean): Promise<BulkChange> {
  return patchNotes(db, noteIds, "archived", archived);
}

export function trashNotes(db: NookDB, noteIds: string[]): Promise<BulkChange> {
  return patchNotes(db, noteIds, "deletedAt", Date.now());
}

export function restoreNotes(db: NookDB, noteIds: string[]): Promise<BulkChange> {
  return patchNotes(db, noteIds, "deletedAt", null, (n) => !isPurged(n));
}

/** Adds and removes tags on notes. Other tags on the notes stay as they are. */
export async function retagNotes(
  db: NookDB,
  noteIds: string[],
  { add = [], remove = [] }: { add?: string[]; remove?: string[] },
): Promise<BulkChange> {
  const changed = await db.transaction("rw", db.notes, db.noteTags, db.outbox, async () => {
    const notes = (await db.notes.bulkGet(noteIds)).filter((n): n is Note => n !== undefined && n.deletedAt === null);
    const wanted = notes.flatMap((n) => [
      ...add.map((tagId) => ({ noteId: n.id, tagId, on: true })),
      ...remove.map((tagId) => ({ noteId: n.id, tagId, on: false })),
    ]);
    const links = await db.noteTags.bulkGet(wanted.map((w) => noteTagId(w.noteId, w.tagId)));
    const now = Date.now();
    const writes = wanted.flatMap(({ noteId, tagId, on }, i): NoteTag[] => {
      const link = links[i];
      if ((link !== undefined && link.deletedAt === null) === on) return [];
      const base = link ?? { ...syncFields(now), id: noteTagId(noteId, tagId), noteId, tagId };
      return [{ ...base, deletedAt: on ? null : now }];
    });
    if (writes.length) await save(db, "noteTags", writes);
    return writes;
  });
  if (changed.length === 0) return UNCHANGED;
  return {
    count: new Set(changed.map((l) => l.noteId)).size,
    undo: async () => {
      const now = Date.now();
      await save(db, "noteTags", changed.map((l) => ({ ...l, deletedAt: l.deletedAt === null ? now : null })));
    },
  };
}
