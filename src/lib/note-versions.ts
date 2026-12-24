import Dexie from "dexie";
import type { NookDB } from "./local/db";
import { save } from "./local/repo";
import { syncFields, type Note, type NoteText, type NoteVersion } from "./model";
import { diffLines } from "./sync/text-merge";

/**
 * Version history of notes: earlier texts, kept while a note is edited so
 * they can be read or restored. Versions are ordinary synced records, so the
 * history works offline and is the same on every device.
 */

/** While a note is being edited, a version is kept at most this often. */
export const VERSION_INTERVAL_MS = 10 * 60 * 1000;
/** An edit that removes this many characters at once always keeps the text it replaces. */
export const LARGE_CUT = 200;
/** Most versions kept per note, and most characters in all of them together. */
export const MAX_VERSIONS = 50;
export const MAX_HISTORY_CHARS = 2_000_000;
/** What the server accepts in one record. */
const MAX_CONTENT = 1_000_000;
const MAX_TITLE = 500;

const isBlank = (t: NoteText) => !t.title.trim() && !t.content.trim();
const sameText = (a: NoteText, b: NoteText) => a.title === b.title && a.content === b.content;
const fits = (t: NoteText) => t.title.length <= MAX_TITLE && t.content.length <= MAX_CONTENT;

/** A note's earlier versions, newest first. */
export async function versionsOf(db: NookDB, noteId: string): Promise<NoteVersion[]> {
  const versions = await db.noteVersions.where("noteId").equals(noteId).toArray();
  return versions.filter((v) => v.deletedAt === null).sort((a, b) => b.savedAt - a.savedAt || b.createdAt - a.createdAt);
}

/**
 * Called before a note's text is replaced, in the same transaction. Keeps the
 * current text if the last version is old enough, or if the edit removes a
 * lot at once, so typing does not fill the history with half-written words.
 */
export async function keepVersion(db: NookDB, current: Note, next: NoteText, now = Date.now()): Promise<void> {
  // Deleted versions count too, or clearing the history would start it again at once.
  const latest = await db.noteVersions
    .where("[noteId+createdAt]")
    .between([current.id, Dexie.minKey], [current.id, Dexie.maxKey])
    .last();
  // The distance, not the difference: another device's clock may run ahead.
  const due = Math.abs(now - (latest?.createdAt ?? current.createdAt)) >= VERSION_INTERVAL_MS;
  if (due || current.content.length - next.content.length >= LARGE_CUT) await addVersion(db, current, now);
}

async function addVersion(db: NookDB, note: Note, now: number): Promise<void> {
  if (isBlank(note) || !fits(note)) return;
  const versions = await versionsOf(db, note.id);
  if (versions.some((v) => sameText(v, note))) return;
  const version: NoteVersion = {
    ...syncFields(now),
    noteId: note.id,
    title: note.title,
    content: note.content,
    savedAt: note.updatedAt,
  };
  await save(db, "noteVersions", version);
  await erase(db, surplus([version, ...versions]));
}

/**
 * Versions to drop to get back within the limits. The one closest in time to
 * the version before it goes first, so a long history thins out evenly
 * instead of losing its beginning. The newest is always kept.
 */
export function surplus(versions: NoteVersion[]): NoteVersion[] {
  const kept = [...versions].sort((a, b) => b.savedAt - a.savedAt);
  const dropped: NoteVersion[] = [];
  let chars = kept.reduce((n, v) => n + v.content.length, 0);
  while (kept.length > 1 && (kept.length > MAX_VERSIONS || chars > MAX_HISTORY_CHARS)) {
    let at = kept.length - 1;
    let smallest = Infinity;
    for (let i = 1; i < kept.length - 1; i++) {
      const gap = kept[i].savedAt - kept[i + 1].savedAt;
      if (gap < smallest) [smallest, at] = [gap, i];
    }
    const [version] = kept.splice(at, 1);
    chars -= version.content.length;
    dropped.push(version);
  }
  return dropped;
}

/** Deletes versions along with their text; only the marker other devices need stays. */
async function erase(db: NookDB, versions: NoteVersion[]): Promise<void> {
  if (versions.length === 0) return;
  const now = Date.now();
  await save(db, "noteVersions", versions.map((v) => ({ ...v, title: "", content: "", deletedAt: now })));
}

/** Deletes every version of the given notes, and returns what was deleted. */
export async function eraseHistory(db: NookDB, noteIds: string[]): Promise<NoteVersion[]> {
  return db.transaction("rw", db.noteVersions, db.outbox, async () => {
    const versions = (await db.noteVersions.where("noteId").anyOf(noteIds).toArray()).filter((v) => v.deletedAt === null);
    await erase(db, versions);
    return versions;
  });
}

/** Puts back versions returned by `eraseHistory`. */
export async function undoErase(db: NookDB, versions: NoteVersion[]): Promise<void> {
  if (versions.length) await save(db, "noteVersions", versions);
}

/**
 * Replaces a note's text with an earlier one. The text it replaces always
 * goes into the history, so this can be undone. Returns that text.
 */
export async function restoreText(db: NookDB, noteId: string, text: NoteText): Promise<NoteText | undefined> {
  return db.transaction("rw", db.notes, db.noteVersions, db.outbox, async () => {
    const current = await db.notes.get(noteId);
    if (!current) return undefined;
    if (!sameText(current, text)) {
      await addVersion(db, current, Date.now());
      await save(db, "notes", { ...current, title: text.title, content: text.content });
    }
    return { title: current.title, content: current.content };
  });
}

export type DiffRow = { type: "same" | "added" | "removed"; text: string } | { type: "skipped"; count: number };

/** Unchanged lines shown around each change. */
const CONTEXT = 2;

/** What changed from one text to another, line by line, with long unchanged parts left out. */
export function describeChanges(before: string, after: string): DiffRow[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const hunks = diffLines(a, b);
  const rows: DiffRow[] = [];
  let pos = 0;
  hunks.forEach((h, i) => {
    unchanged(a.slice(pos, h.aStart), i > 0, true);
    for (const text of a.slice(h.aStart, h.aEnd)) rows.push({ type: "removed", text });
    for (const text of b.slice(h.bStart, h.bEnd)) rows.push({ type: "added", text });
    pos = h.aEnd;
  });
  if (hunks.length > 0) unchanged(a.slice(pos), true, false);
  return rows;

  function unchanged(lines: string[], afterChange: boolean, beforeChange: boolean) {
    const head = afterChange ? CONTEXT : 0;
    const tail = beforeChange ? CONTEXT : 0;
    // Replacing a single line with "1 unchanged line" saves nothing.
    const skip = lines.length - head - tail > 1;
    const push = (list: string[]) => list.forEach((text) => rows.push({ type: "same", text }));
    if (!skip) return push(lines);
    push(lines.slice(0, head));
    rows.push({ type: "skipped", count: lines.length - head - tail });
    push(lines.slice(lines.length - tail));
  }
}
