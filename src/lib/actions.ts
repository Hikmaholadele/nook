import { attachmentIds } from "./attachments/refs";
import { removeUnusedAttachments } from "./attachments/store";
import { cardKey, extractCards } from "./cards/extract";
import type { NookDB } from "./local/db";
import { live, remove, save, update } from "./local/repo";
import {
  noteTagId,
  syncFields,
  type Bookmark,
  type Card,
  type Deck,
  type Note,
  type NoteText,
  type Notebook,
  type Rating,
  type ReviewLog,
  type SrsState,
  type Tag,
} from "./model";
import { mergeNote } from "./sync/note-merge";
import { eraseHistory, keepVersion } from "./note-versions";
import { asTree, planKeyMove, planNotebookMove, type DropPosition, type KeyMove, type NotebookChange } from "./notebook-move";
import { startOfTomorrow } from "./srs/queue";
import { DEFAULT_CONFIG, initialSrsState, schedule, type SchedulerConfig } from "./srs/scheduler";

/**
 * Domain operations. UI components call these rather than writing records
 * directly, so the rules (cascades, tag links, scheduling) live in one place.
 */

export async function createNote(
  db: NookDB,
  init: Partial<Pick<Note, "title" | "content" | "notebookId">> = {},
): Promise<Note> {
  const [note] = await save(db, "notes", {
    ...syncFields(),
    notebookId: init.notebookId ?? null,
    title: init.title ?? "",
    content: init.content ?? "",
    pinned: false,
    archived: false,
  });
  return note;
}

/**
 * Saves text typed in the editor. `base` is the text the typing started from:
 * if the stored note has changed since (a sync brought in edits from another
 * device), the two are merged instead of the older text being written back.
 * The replaced text may be kept as an earlier version (see note-versions.ts).
 * Returns the text now stored, and whether a conflict copy had to be made.
 */
export async function saveNoteText(
  db: NookDB,
  noteId: string,
  base: NoteText,
  next: NoteText,
): Promise<(NoteText & { conflict: boolean }) | undefined> {
  return db.transaction("rw", db.notes, db.noteVersions, db.outbox, async () => {
    const current = await db.notes.get(noteId);
    if (!current) return undefined;
    const typed: Note = { ...current, ...next, updatedAt: Math.max(Date.now(), current.updatedAt) };
    const { note, copy } = mergeNote({ ...current, ...base }, typed, current);
    if (copy) await save(db, "notes", copy);
    if (note.title !== current.title || note.content !== current.content) {
      await keepVersion(db, current, note);
      await save(db, "notes", { ...current, title: note.title, content: note.content });
    }
    return { title: note.title, content: note.content, conflict: copy !== null };
  });
}

/** Notebooks that are not deleted, as the tree the sidebar shows. */
const notebookTree = async (db: NookDB) => asTree(await live(db, "notebooks"));

export async function createNotebook(db: NookDB, name: string, parentId: string | null = null): Promise<Notebook> {
  const siblings = (await notebookTree(db)).filter((n) => n.parentId === parentId);
  const [notebook] = await save(db, "notebooks", {
    ...syncFields(),
    name: name.trim() || "Untitled notebook",
    parentId,
    icon: null,
    sortOrder: siblings.reduce((m, n) => Math.max(m, n.sortOrder), 0) + 1,
  });
  return notebook;
}

/** Ids of a notebook and every notebook nested inside it. */
export function descendantIds(rootId: string, notebooks: Notebook[]): Set<string> {
  const ids = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of notebooks) {
      if (n.parentId && ids.has(n.parentId) && !ids.has(n.id)) {
        ids.add(n.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** Whether moving `id` under `newParentId` would create a cycle. */
export function wouldCycle(id: string, newParentId: string | null, notebooks: Notebook[]): boolean {
  return newParentId !== null && descendantIds(id, notebooks).has(newParentId);
}

/**
 * Writes planned notebook placements (from notebook-move.ts). Also used to
 * undo a move by passing the previous placements. Returns what was written.
 */
export async function placeNotebooks(db: NookDB, changes: NotebookChange[] | null): Promise<NotebookChange[]> {
  if (!changes || changes.length === 0) return [];
  const current = await db.notebooks.bulkGet(changes.map((c) => c.id));
  const records = changes.flatMap((c, i) => {
    const nb = current[i];
    return nb && nb.deletedAt === null ? [{ ...nb, parentId: c.parentId, sortOrder: c.sortOrder }] : [];
  });
  if (records.length === 0) return [];
  await save(db, "notebooks", records);
  return changes.filter((c) => records.some((r) => r.id === c.id));
}

/**
 * Moves a notebook before, after or inside another one (`targetId` null:
 * to the end of the top level). Returns the placements written: empty when
 * nothing changed or the move was refused (into its own sub-notebooks).
 */
export async function moveNotebook(
  db: NookDB,
  id: string,
  targetId: string | null,
  position: DropPosition,
): Promise<NotebookChange[]> {
  return placeNotebooks(db, planNotebookMove(await notebookTree(db), id, targetId, position));
}

/** Keyboard version of `moveNotebook`. */
export async function moveNotebookByKey(db: NookDB, id: string, move: KeyMove): Promise<NotebookChange[]> {
  return placeNotebooks(db, planKeyMove(await notebookTree(db), id, move));
}

/**
 * Deletes a notebook and its sub-notebooks. Their notes are kept and moved
 * to "Unfiled" so nothing written is lost by tidying up folders. In one
 * transaction, so an edit saved meanwhile is not overwritten with older text.
 */
export async function deleteNotebook(db: NookDB, id: string): Promise<number> {
  return db.transaction("rw", db.notebooks, db.notes, db.outbox, async () => {
    const ids = descendantIds(id, await notebookTree(db));
    const notes = (await live(db, "notes")).filter((n) => n.notebookId && ids.has(n.notebookId));
    if (notes.length) await save(db, "notes", notes.map((n) => ({ ...n, notebookId: null })));
    await remove(db, "notebooks", [...ids]);
    return notes.length;
  });
}

export async function ensureTag(db: NookDB, name: string, color = "slate"): Promise<Tag> {
  const clean = name.trim().replace(/^#/, "").slice(0, 64);
  const existing = (await live(db, "tags")).find((t) => t.name.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const [tag] = await save(db, "tags", { ...syncFields(), name: clean, color });
  return tag;
}

/** Makes a note's tags exactly `tagIds`, adding and removing links as needed. */
export async function setNoteTags(db: NookDB, noteId: string, tagIds: string[]): Promise<void> {
  const links = await db.noteTags.where("noteId").equals(noteId).toArray();
  const want = new Set(tagIds);
  const toRemove = links.filter((l) => l.deletedAt === null && !want.has(l.tagId)).map((l) => l.id);
  const toAdd = tagIds
    .filter((tagId) => !links.some((l) => l.tagId === tagId && l.deletedAt === null))
    .map((tagId) => {
      const id = noteTagId(noteId, tagId);
      const prior = links.find((l) => l.id === id);
      return { ...(prior ?? syncFields()), id, noteId, tagId, deletedAt: null };
    });
  if (toAdd.length) await save(db, "noteTags", toAdd);
  if (toRemove.length) await remove(db, "noteTags", toRemove);
}

export async function deleteTag(db: NookDB, tagId: string): Promise<void> {
  const links = await db.noteTags.where("tagId").equals(tagId).toArray();
  await remove(db, "noteTags", links.map((l) => l.id));
  await remove(db, "tags", [tagId]);
}

/** Moves a note to the trash. It keeps its tags, so restoring brings them back. */
export async function deleteNote(db: NookDB, noteId: string): Promise<void> {
  await remove(db, "notes", [noteId]);
}

/**
 * Empties the trash. Deletes must stay as tombstones so they sync, so this
 * clears the notes' text; trash views hide notes that are deleted and empty.
 * Their earlier versions, and images that only those notes used, go too.
 */
export async function emptyTrash(db: NookDB): Promise<number> {
  // In one transaction, so a note restored meanwhile is not emptied.
  const trashed = await db.transaction("rw", db.notes, db.noteTags, db.outbox, async () => {
    const notes = (await db.notes.toArray()).filter((n) => n.deletedAt !== null && (n.title || n.content));
    const links = await db.noteTags.where("noteId").anyOf(notes.map((n) => n.id)).primaryKeys();
    await remove(db, "noteTags", links);
    if (notes.length) await save(db, "notes", notes.map((n) => ({ ...n, title: "", content: "" })));
    return notes;
  });
  // Every emptied note, not just these: a version may have synced in from another device since.
  const emptied = (await db.notes.toArray()).filter(isPurged);
  const erased = await eraseHistory(db, emptied.map((n) => n.id));
  await removeUnusedAttachments(db, {
    skipGrace: new Set([...trashed, ...erased].flatMap((n) => attachmentIds(n.content))),
  });
  return trashed.length;
}

export function isPurged(note: Note): boolean {
  return note.deletedAt !== null && !note.title && !note.content;
}

export async function restoreNote(db: NookDB, noteId: string): Promise<void> {
  await update(db, "notes", noteId, { deletedAt: null });
}

export async function createDeck(db: NookDB, name: string, description = ""): Promise<Deck> {
  const [deck] = await save(db, "decks", { ...syncFields(), name: name.trim() || "Untitled deck", description });
  return deck;
}

/** Deletes a deck and its cards. In one transaction, so a card saved meanwhile is not left behind. */
export async function deleteDeck(db: NookDB, deckId: string): Promise<void> {
  await db.transaction("rw", db.decks, db.cards, db.outbox, async () => {
    const cards = await db.cards.where("deckId").equals(deckId).toArray();
    await remove(db, "cards", cards.map((c) => c.id));
    await remove(db, "decks", [deckId]);
  });
}

/**
 * The decks to show, by name. One deleted on another device still counts while
 * it has cards: cards added or studied here in the meantime are kept, and
 * would otherwise come up for review with no deck to edit or delete them in.
 */
export async function listDecks(db: NookDB): Promise<Deck[]> {
  const decks = await live(db, "decks");
  const deleted = await db.decks.filter((d) => d.deletedAt !== null).toArray();
  if (deleted.length > 0) {
    const cards = await db.cards.where("deckId").anyOf(deleted.map((d) => d.id)).toArray();
    const inUse = new Set(cards.filter((c) => c.deletedAt === null).map((c) => c.deckId));
    decks.push(...deleted.filter((d) => inUse.has(d.id)));
  }
  return decks.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createCards(
  db: NookDB,
  deckId: string,
  cards: { front: string; back: string; noteId?: string | null }[],
): Promise<Card[]> {
  const now = Date.now();
  return save(
    db,
    "cards",
    cards.map((c, i) => ({
      ...syncFields(now + i),
      ...initialSrsState(now),
      deckId,
      noteId: c.noteId ?? null,
      front: c.front.trim(),
      back: c.back.trim(),
      suspended: false,
    })),
  );
}

/**
 * Creates cards for the `question :: answer` and Q:/A: lines in a note,
 * skipping ones already made from this note. Returns how many were added.
 */
export async function generateCardsFromNote(db: NookDB, note: Note, deckId: string): Promise<number> {
  const found = extractCards(note.content);
  if (found.length === 0) return 0;
  const existing = (await db.cards.where("noteId").equals(note.id).toArray()).filter((c) => c.deletedAt === null);
  const known = new Set(existing.map(cardKey));
  const fresh = found.filter((c) => {
    const key = cardKey(c);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
  if (fresh.length) await createCards(db, deckId, fresh.map((c) => ({ ...c, noteId: note.id })));
  return fresh.length;
}

/** The part of a card that studying changes. The rest may be newer in the database than on screen. */
function scheduleOf({ state, due, interval, ease, reps, lapses, step, lastReviewedAt }: SrsState): SrsState {
  return { state, due, interval, ease, reps, lapses, step, lastReviewedAt };
}

/** Records an answer: reschedules the card and logs the review, atomically. */
export async function answerCard(
  db: NookDB,
  card: Card,
  rating: Rating,
  durationMs: number,
  now = Date.now(),
  config: SchedulerConfig = DEFAULT_CONFIG,
): Promise<{ card: Card; logId: string }> {
  const next = scheduleOf(schedule(card, rating, now, config));
  const log: ReviewLog = {
    ...syncFields(now),
    cardId: card.id,
    rating,
    reviewedAt: now,
    stateBefore: card.state,
    intervalBefore: card.interval,
    intervalAfter: next.interval,
    durationMs: Math.max(0, Math.min(Math.round(durationMs), 86_400_000)),
  };
  return db.transaction("rw", db.cards, db.reviewLogs, db.outbox, async () => {
    const saved = await update(db, "cards", card.id, next);
    await save(db, "reviewLogs", log);
    return { card: saved ?? { ...card, ...next }, logId: log.id };
  });
}

/**
 * Leaves a card out of today's reviews. Only its due date moves, so it keeps
 * its place in the schedule, and the skip syncs like any other change.
 */
export async function skipCard(db: NookDB, card: Card, now = Date.now()): Promise<void> {
  await update(db, "cards", card.id, { due: startOfTomorrow(now) });
}

/**
 * Undoes an answer, a skip or a suspension by restoring the card's previous
 * schedule. Its text, deck or deletion may have changed on another device
 * since; that is kept.
 */
export async function undoAnswer(db: NookDB, before: Card, logId: string | null): Promise<void> {
  await db.transaction("rw", db.cards, db.reviewLogs, db.outbox, async () => {
    await update(db, "cards", before.id, { ...scheduleOf(before), suspended: before.suspended });
    if (logId) await remove(db, "reviewLogs", [logId]);
  });
}

export async function resetCard(db: NookDB, card: Card): Promise<void> {
  await update(db, "cards", card.id, initialSrsState(Date.now()));
}

export function normaliseUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return trimmed;
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function isSafeUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export async function saveBookmark(
  db: NookDB,
  input: Pick<Bookmark, "url" | "title" | "description" | "tags" | "notebookId"> & { id?: string },
): Promise<Bookmark> {
  const url = normaliseUrl(input.url);
  const existing = input.id ? await db.bookmarks.get(input.id) : undefined;
  const base = existing ?? { ...syncFields(), read: false };
  let fallbackTitle = url;
  try {
    fallbackTitle = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    /* keep url */
  }
  const [bookmark] = await save(db, "bookmarks", {
    ...base,
    url,
    title: input.title.trim() || fallbackTitle,
    description: input.description.trim(),
    tags: [...new Set(input.tags.map((t) => t.trim().replace(/^#/, "")).filter(Boolean))],
    notebookId: input.notebookId,
  });
  return bookmark;
}
