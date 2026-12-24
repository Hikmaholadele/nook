import type { ImageType } from "./attachments/image";

/**
 * Domain model shared by the browser (IndexedDB) and the server (Postgres).
 *
 * Every synced record carries the same bookkeeping fields:
 * - `id`         client-generated UUID, so records can be created offline
 * - `createdAt`  epoch milliseconds
 * - `updatedAt`  epoch milliseconds, used for conflict resolution
 * - `deletedAt`  epoch milliseconds or null; deletes are soft so they can sync
 */

export interface SyncFields {
  id: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

/** A notebook. Notebooks nest through `parentId` to act as folders. */
export interface Notebook extends SyncFields {
  name: string;
  parentId: string | null;
  icon: string | null;
  sortOrder: number;
}

export interface Note extends SyncFields {
  notebookId: string | null;
  title: string;
  /** Markdown source. */
  content: string;
  pinned: boolean;
  archived: boolean;
}

export type NoteText = Pick<Note, "title" | "content">;

export interface Tag extends SyncFields {
  name: string;
  color: string;
}

/** Many-to-many link between notes and tags. `id` is `${noteId}:${tagId}`. */
export interface NoteTag extends SyncFields {
  noteId: string;
  tagId: string;
}

/**
 * Per-deck study options. Each one is optional: `null` (or missing, for decks
 * saved by older versions) means "use the default" from the user's settings
 * or the scheduler.
 */
export interface DeckOptions {
  /** New cards introduced per day from this deck. */
  newPerDay?: number | null;
  /** Review cards shown per day from this deck. */
  reviewsPerDay?: number | null;
  /** Learning steps for new cards, in minutes. */
  learningSteps?: number[] | null;
  /** Relearning steps after a lapse, in minutes. An empty list skips relearning. */
  relearningSteps?: number[] | null;
}

export interface Deck extends SyncFields, DeckOptions {
  name: string;
  description: string;
}

export type CardState = "new" | "learning" | "review" | "relearning";

export interface SrsState {
  state: CardState;
  /** When the card is next due, epoch ms. */
  due: number;
  /** Current interval in days (0 while learning). */
  interval: number;
  /** Ease factor, e.g. 2.5. */
  ease: number;
  reps: number;
  lapses: number;
  /** Index into the learning or relearning steps. */
  step: number;
  lastReviewedAt: number | null;
}

export interface Card extends SyncFields, SrsState {
  deckId: string;
  /** Optional source note the card was created from. */
  noteId: string | null;
  front: string;
  back: string;
  suspended: boolean;
}

export type Rating = 1 | 2 | 3 | 4; // again, hard, good, easy

export interface ReviewLog extends SyncFields {
  cardId: string;
  rating: Rating;
  reviewedAt: number;
  stateBefore: CardState;
  intervalBefore: number;
  intervalAfter: number;
  durationMs: number;
}

export interface Bookmark extends SyncFields {
  url: string;
  title: string;
  description: string;
  notebookId: string | null;
  tags: string[];
  read: boolean;
}

/**
 * An image used in notes or cards, referred to as `attachment:<id>` in their
 * Markdown. This record syncs like any other; the image bytes travel
 * separately (see `src/lib/attachments/transfer.ts`) and never change.
 */
export interface Attachment extends SyncFields {
  /** Original file name. */
  name: string;
  type: ImageType;
  /** Bytes. */
  size: number;
  width: number;
  height: number;
}

/**
 * Earlier text of a note, kept so it can be read or brought back (see
 * `note-versions.ts`). Never edited; a deleted version has its text cleared.
 * `createdAt` is when it was put aside, `savedAt` when that text was written.
 */
export interface NoteVersion extends SyncFields {
  noteId: string;
  title: string;
  content: string;
  savedAt: number;
}

export interface Collections {
  notebooks: Notebook;
  notes: Note;
  tags: Tag;
  noteTags: NoteTag;
  decks: Deck;
  cards: Card;
  reviewLogs: ReviewLog;
  bookmarks: Bookmark;
  attachments: Attachment;
  noteVersions: NoteVersion;
}

export type CollectionName = keyof Collections;

export const COLLECTIONS: CollectionName[] = [
  "notebooks",
  "notes",
  "tags",
  "noteTags",
  "decks",
  "cards",
  "reviewLogs",
  "bookmarks",
  "attachments",
  "noteVersions",
];

export type AnyRecord = Collections[CollectionName];

export function newId(): string {
  return crypto.randomUUID();
}

export function syncFields(now = Date.now()): SyncFields {
  return { id: newId(), createdAt: now, updatedAt: now, deletedAt: null };
}

export function noteTagId(noteId: string, tagId: string): string {
  return `${noteId}:${tagId}`;
}
