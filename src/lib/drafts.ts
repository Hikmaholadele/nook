import { isPurged, saveNoteText } from "./actions";
import type { NookDB } from "./local/db";
import type { NoteText } from "./model";

/**
 * Text that was not in the database yet when its note or the page was closed.
 * IndexedDB only writes asynchronously: a browser drops unfinished writes when
 * a page closes, and a write can fail, for example on a full device. Local
 * storage writes at once.
 */
interface Draft {
  /** The text the typing started from, as for `saveNoteText()`. */
  base: NoteText;
  text: NoteText;
}

/** The database is named after the account, so accounts sharing a browser stay apart. */
const prefix = (db: NookDB) => `nook:draft:${db.name}:`;

const pick = ({ title, content }: NoteText): NoteText => ({ title, content });
const isText = (v: unknown): v is NoteText =>
  typeof v === "object" && v !== null && "title" in v && "content" in v && typeof v.title === "string" && typeof v.content === "string";

export function keepDraft(db: NookDB, noteId: string, base: NoteText, text: NoteText): void {
  try {
    localStorage.setItem(prefix(db) + noteId, JSON.stringify({ base: pick(base), text: pick(text) } satisfies Draft));
  } catch {
    /* Storage unavailable or full: the save in the database may still make it. */
  }
}

export function dropDraft(db: NookDB, noteId: string): void {
  try {
    localStorage.removeItem(prefix(db) + noteId);
  } catch {
    /* storage unavailable */
  }
}

function draftIds(db: NookDB): string[] {
  try {
    return Object.keys(localStorage).flatMap((key) => (key.startsWith(prefix(db)) ? [key.slice(prefix(db).length)] : []));
  } catch {
    return [];
  }
}

export function dropAllDrafts(db: NookDB): void {
  for (const id of draftIds(db)) dropDraft(db, id);
}

export function readDraft(db: NookDB, noteId: string): Draft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(prefix(db) + noteId) ?? "null");
    return isText(draft?.base) && isText(draft?.text) ? draft : null;
  } catch {
    return null;
  }
}

/**
 * Saves what an earlier visit could not, merged with anything that changed
 * since. A draft that had been saved after all changes nothing. Never throws:
 * one that cannot be saved now is kept for the next visit.
 */
export async function recoverDrafts(db: NookDB): Promise<void> {
  for (const id of draftIds(db)) {
    const draft = readDraft(db, id);
    try {
      const note = await db.notes.get(id);
      if (draft && note && !isPurged(note)) await saveNoteText(db, id, draft.base, draft.text);
      dropDraft(db, id);
    } catch {
      /* kept */
    }
  }
}
