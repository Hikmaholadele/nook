import { z } from "zod";
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from "../attachments/image";
import type { CollectionName } from "../model";

/**
 * Validation for records crossing the network. The server never trusts a
 * client payload: every pushed record is parsed against these schemas, and
 * unknown fields are stripped.
 */

const ts = z.number().int().nonnegative().max(8.64e15);
const id = z.string().min(1).max(100);
/** Text from the user. Postgres cannot store the NUL character, which pasted or imported text may contain. */
const text = (max: number, min = 0) =>
  z
    .string()
    .max(max)
    .transform((s) => s.replaceAll("\0", ""))
    .refine((s) => s.length >= min);

const syncFields = {
  id,
  createdAt: ts,
  updatedAt: ts,
  deletedAt: ts.nullable(),
};

export const notebookSchema = z.object({
  ...syncFields,
  name: text(200),
  parentId: id.nullable(),
  icon: text(16).nullable(),
  sortOrder: z.number().finite(),
});

export const noteSchema = z.object({
  ...syncFields,
  notebookId: id.nullable(),
  title: text(500),
  content: text(1_000_000),
  pinned: z.boolean(),
  archived: z.boolean(),
});

export const tagSchema = z.object({
  ...syncFields,
  name: text(64, 1),
  color: text(32),
});

export const noteTagSchema = z.object({
  ...syncFields,
  noteId: id,
  tagId: id,
});

/** Daily limits are capped like the global ones in settings. */
const dailyLimit = z.number().int().min(0).max(9_999).nullable().optional();
/** Steps are minutes, from 1 minute up to 30 days. */
const steps = (min: number) =>
  z.array(z.number().finite().min(1).max(43_200)).min(min).max(10).nullable().optional();

export const deckSchema = z.object({
  ...syncFields,
  name: text(200),
  description: text(5_000),
  newPerDay: dailyLimit,
  reviewsPerDay: dailyLimit,
  learningSteps: steps(1),
  relearningSteps: steps(0),
});

const cardState = z.enum(["new", "learning", "review", "relearning"]);

export const cardSchema = z.object({
  ...syncFields,
  deckId: id,
  noteId: id.nullable(),
  front: text(20_000),
  back: text(20_000),
  suspended: z.boolean(),
  state: cardState,
  due: ts,
  interval: z.number().finite().nonnegative(),
  ease: z.number().finite().positive(),
  reps: z.number().int().nonnegative(),
  lapses: z.number().int().nonnegative(),
  step: z.number().int().nonnegative(),
  lastReviewedAt: ts.nullable(),
});

export const reviewLogSchema = z.object({
  ...syncFields,
  cardId: id,
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  reviewedAt: ts,
  stateBefore: cardState,
  intervalBefore: z.number().finite().nonnegative(),
  intervalAfter: z.number().finite().nonnegative(),
  durationMs: z.number().int().nonnegative().max(86_400_000),
});

export const bookmarkSchema = z.object({
  ...syncFields,
  url: text(2_048),
  title: text(500),
  description: text(5_000),
  notebookId: id.nullable(),
  tags: z.array(text(64)).max(50),
  read: z.boolean(),
});

const pixels = z.number().int().positive().max(100_000);

export const attachmentSchema = z.object({
  ...syncFields,
  name: text(200),
  type: z.enum(IMAGE_TYPES),
  size: z.number().int().nonnegative().max(MAX_IMAGE_BYTES),
  width: pixels,
  height: pixels,
});

/** NUL characters are dropped because Postgres cannot store them. */
const versionText = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => s.replaceAll("\0", ""));

export const noteVersionSchema = z.object({
  ...syncFields,
  noteId: id,
  title: versionText(500),
  content: versionText(1_000_000),
  savedAt: ts,
});

export const collectionSchemas = {
  notebooks: notebookSchema,
  notes: noteSchema,
  tags: tagSchema,
  noteTags: noteTagSchema,
  decks: deckSchema,
  cards: cardSchema,
  reviewLogs: reviewLogSchema,
  bookmarks: bookmarkSchema,
  attachments: attachmentSchema,
  noteVersions: noteVersionSchema,
} satisfies Record<CollectionName, z.ZodType>;

/** Most records a client may push in one request, across all collections. */
export const MAX_PUSH = 2_000;

const changeSet = z
  .object(
    Object.fromEntries(
      Object.entries(collectionSchemas).map(([k, s]) => [k, z.array(s).optional()]),
    ) as { [K in CollectionName]: z.ZodOptional<z.ZodArray<(typeof collectionSchemas)[K]>> },
  )
  .refine(
    (c) => Object.values(c).reduce((n, list) => n + (list?.length ?? 0), 0) <= MAX_PUSH,
    { message: `At most ${MAX_PUSH} records per request` },
  );

export const syncRequestSchema = z.object({
  cursor: z.number().int().nonnegative(),
  changes: changeSet,
  /**
   * For pushed notes the client can merge: the `updatedAt` of the server
   * version its edits started from, by note id. If the server has moved on,
   * it refuses the push and returns its version instead of overwriting it.
   */
  noteBases: z.record(id, ts).optional(),
});

export type SyncRequest = z.infer<typeof syncRequestSchema>;
export type ChangeSet = z.infer<typeof changeSet>;

export interface SyncResponse {
  cursor: number;
  changes: ChangeSet;
  /** True when the server has more changes than fit in this response. */
  more: boolean;
}

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, "Use at least 8 characters").max(200),
});

export const forgotPasswordSchema = credentialsSchema.pick({ email: true });

export const resetPasswordSchema = credentialsSchema.pick({ password: true }).extend({
  token: z.string().min(1).max(1000),
});

export const registerSchema = credentialsSchema.extend({
  name: z.string().trim().min(1, "Tell us your name").max(100),
});
