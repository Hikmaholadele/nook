import { sql } from "drizzle-orm";
import type { ImageType } from "../../lib/attachments/image";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Server-side data model.
 *
 * Every synced table is keyed by (user_id, id): ids are generated on the
 * client, so scoping the key by user means one account can never collide with
 * (or overwrite) another account's rows.
 *
 * `seq` is a value from one global sequence, re-assigned on every write. A
 * client pulls "everything with seq greater than my cursor" to catch up.
 *
 * Relationships between synced records (note -> notebook, card -> deck, ...)
 * are indexed but not enforced with foreign keys. Records are created offline
 * and arrive in any order, and deletes are soft, so the application resolves
 * dangling references instead (a note whose notebook is gone shows as
 * unfiled, for example).
 */

export const syncSeq = pgSequence("sync_seq");

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  /** Bumped to invalidate every existing session for the user. */
  sessionVersion: integer("session_version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Fixed-window counters for authentication attempts (see
 * `src/server/auth/rate-limit.ts`). Kept in Postgres rather than memory so the
 * limit holds across serverless instances.
 */
export const authRateLimits = pgTable("auth_rate_limits", {
  key: text("key").primaryKey(),
  windowStart: bigint("window_start", { mode: "number" }).notNull(),
  count: integer("count").notNull(),
});

const ms = (name: string) => bigint(name, { mode: "number" });

function syncColumns() {
  return {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
    deletedAt: ms("deleted_at"),
    seq: bigint("seq", { mode: "number" })
      .notNull()
      .default(sql`nextval('sync_seq')`),
  };
}

// The extra-config callback gets the table's built columns; we only need the shared ones.
type SyncKeyColumns = Record<"userId" | "id" | "seq", AnyPgColumn>;

function syncIndexes(name: string) {
  return (t: SyncKeyColumns) => [
    primaryKey({ name: `${name}_pk`, columns: [t.userId, t.id] }),
    index(`${name}_user_seq_idx`).on(t.userId, t.seq),
  ];
}

export const notebooks = pgTable(
  "notebooks",
  {
    ...syncColumns(),
    name: text("name").notNull(),
    parentId: text("parent_id"),
    icon: text("icon"),
    sortOrder: doublePrecision("sort_order").notNull().default(0),
  },
  syncIndexes("notebooks"),
);

export const notes = pgTable(
  "notes",
  {
    ...syncColumns(),
    notebookId: text("notebook_id"),
    title: text("title").notNull(),
    content: text("content").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    archived: boolean("archived").notNull().default(false),
  },
  (t) => [...syncIndexes("notes")(t), index("notes_notebook_idx").on(t.userId, t.notebookId)],
);

export const tags = pgTable(
  "tags",
  {
    ...syncColumns(),
    name: text("name").notNull(),
    color: text("color").notNull(),
  },
  syncIndexes("tags"),
);

export const noteTags = pgTable(
  "note_tags",
  {
    ...syncColumns(),
    noteId: text("note_id").notNull(),
    tagId: text("tag_id").notNull(),
  },
  (t) => [...syncIndexes("note_tags")(t), index("note_tags_tag_idx").on(t.userId, t.tagId)],
);

export const decks = pgTable(
  "decks",
  {
    ...syncColumns(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    // Per-deck study options; null means "use the default".
    newPerDay: integer("new_per_day"),
    reviewsPerDay: integer("reviews_per_day"),
    learningSteps: jsonb("learning_steps").$type<number[]>(),
    relearningSteps: jsonb("relearning_steps").$type<number[]>(),
  },
  syncIndexes("decks"),
);

export const cards = pgTable(
  "cards",
  {
    ...syncColumns(),
    deckId: text("deck_id").notNull(),
    noteId: text("note_id"),
    front: text("front").notNull(),
    back: text("back").notNull(),
    suspended: boolean("suspended").notNull().default(false),
    state: text("state", { enum: ["new", "learning", "review", "relearning"] }).notNull(),
    due: ms("due").notNull(),
    interval: doublePrecision("interval").notNull(),
    ease: doublePrecision("ease").notNull(),
    reps: integer("reps").notNull(),
    lapses: integer("lapses").notNull(),
    step: integer("step").notNull(),
    lastReviewedAt: ms("last_reviewed_at"),
  },
  (t) => [
    ...syncIndexes("cards")(t),
    index("cards_deck_idx").on(t.userId, t.deckId),
    index("cards_due_idx").on(t.userId, t.due),
  ],
);

export const reviewLogs = pgTable(
  "review_logs",
  {
    ...syncColumns(),
    cardId: text("card_id").notNull(),
    rating: integer("rating").notNull(),
    reviewedAt: ms("reviewed_at").notNull(),
    stateBefore: text("state_before").notNull(),
    intervalBefore: doublePrecision("interval_before").notNull(),
    intervalAfter: doublePrecision("interval_after").notNull(),
    durationMs: integer("duration_ms").notNull(),
  },
  (t) => [...syncIndexes("review_logs")(t), index("review_logs_card_idx").on(t.userId, t.cardId)],
);

export const bookmarks = pgTable(
  "bookmarks",
  {
    ...syncColumns(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    notebookId: text("notebook_id"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    read: boolean("read").notNull().default(false),
  },
  syncIndexes("bookmarks"),
);

export const attachments = pgTable(
  "attachments",
  {
    ...syncColumns(),
    name: text("name").notNull(),
    type: text("type").$type<ImageType>().notNull(),
    size: integer("size").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
  },
  syncIndexes("attachments"),
);

/** Earlier texts of notes. Written once; deleting one clears its text. */
export const noteVersions = pgTable(
  "note_versions",
  {
    ...syncColumns(),
    noteId: text("note_id").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    savedAt: ms("saved_at").notNull(),
  },
  syncIndexes("note_versions"),
);

const bytea = customType<{ data: Uint8Array }>({ dataType: () => "bytea" });

/**
 * Image bytes, kept out of the synced tables so a pull never has to carry
 * them. A row can arrive before or after its `attachments` record.
 */
export const attachmentFiles = pgTable(
  "attachment_files",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    type: text("type").$type<ImageType>().notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
  },
  (t) => [primaryKey({ name: "attachment_files_pk", columns: [t.userId, t.id] })],
);

export const syncedTables = {
  notebooks,
  notes,
  tags,
  noteTags,
  decks,
  cards,
  reviewLogs,
  bookmarks,
  attachments,
  noteVersions,
};
