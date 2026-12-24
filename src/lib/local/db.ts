import Dexie, { type EntityTable, type Table } from "dexie";
import type {
  Attachment,
  Bookmark,
  Card,
  CollectionName,
  Collections,
  Deck,
  Note,
  NoteTag,
  NoteVersion,
  Notebook,
  ReviewLog,
  Tag,
} from "../model";

/** A local change that has not reached the server yet. */
export interface OutboxEntry {
  /** `${collection}:${id}` */
  key: string;
  collection: CollectionName;
  id: string;
  queuedAt: number;
  /**
   * Notes only: the version both this device and the server had when the
   * unsent edits began, so they can be merged with edits made elsewhere.
   * Missing for notes the server has never confirmed.
   */
  base?: Note;
  /** `updatedAt` of each version of the note sent since `base`, to recognise our own edits if a reply was lost. */
  sent?: number[];
}

/** The bytes of an attachment held on this device. */
export interface FileEntry {
  /** Same id as the `attachments` record. */
  id: string;
  data: ArrayBuffer;
  /** 0 until the server has the file (a number so it can be indexed). */
  uploaded: 0 | 1;
}

export interface MetaEntry {
  key: string;
  value: unknown;
}

/**
 * The on-device database. Nook is local-first: every screen reads from and
 * writes to IndexedDB, so the app works fully offline; a background sync
 * exchanges changes with the server when it can.
 *
 * Each account gets its own database, so two people sharing a browser never
 * see each other's data.
 */
export class NookDB extends Dexie {
  notebooks!: EntityTable<Notebook, "id">;
  notes!: EntityTable<Note, "id">;
  tags!: EntityTable<Tag, "id">;
  noteTags!: EntityTable<NoteTag, "id">;
  decks!: EntityTable<Deck, "id">;
  cards!: EntityTable<Card, "id">;
  reviewLogs!: EntityTable<ReviewLog, "id">;
  bookmarks!: EntityTable<Bookmark, "id">;
  attachments!: EntityTable<Attachment, "id">;
  noteVersions!: EntityTable<NoteVersion, "id">;
  files!: EntityTable<FileEntry, "id">;
  outbox!: EntityTable<OutboxEntry, "key">;
  meta!: EntityTable<MetaEntry, "key">;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      notebooks: "id, parentId, updatedAt",
      notes: "id, notebookId, updatedAt",
      tags: "id, name",
      noteTags: "id, noteId, tagId",
      decks: "id",
      cards: "id, deckId, noteId, due",
      reviewLogs: "id, cardId, reviewedAt",
      bookmarks: "id, updatedAt",
      outbox: "key, collection",
      meta: "key",
    });
    this.version(2)
      .stores({ attachments: "id", files: "id, uploaded" })
      // The previous version of the app skipped over attachments other devices
      // had already synced, so pull everything once more.
      .upgrade((tx) => tx.table("meta").delete("cursor"));
    this.version(3)
      .stores({ noteVersions: "id, noteId, [noteId+createdAt]" })
      // As above, for versions synced by other devices.
      .upgrade((tx) => tx.table("meta").delete("cursor"));
  }

  /** Typed access to a synced collection by name. */
  coll<K extends CollectionName>(name: K): Table<Collections[K], string> {
    return this[name] as unknown as Table<Collections[K], string>;
  }
}

export function databaseName(userId: string): string {
  return `nook-${userId}`;
}
