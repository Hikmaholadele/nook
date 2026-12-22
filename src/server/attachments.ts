import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { MAX_ACCOUNT_IMAGE_BYTES, type ImageType } from "@/lib/attachments/image";
import { getDb, type Database } from "./db/client";
import { attachmentFiles, attachments } from "./db/schema";

export type StoreResult = "stored" | "deleted" | "full";

/**
 * Stores an image file. Files are immutable: sending the same id again (a
 * retry after a lost response) changes nothing. Takes the same per-user lock
 * as sync, so parallel uploads cannot slip past the storage limit together.
 */
export async function storeFile(
  userId: string,
  id: string,
  type: ImageType,
  data: Uint8Array,
  limit = MAX_ACCOUNT_IMAGE_BYTES,
): Promise<StoreResult> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    const [record] = await tx
      .select({ deletedAt: attachments.deletedAt })
      .from(attachments)
      .where(and(eq(attachments.userId, userId), eq(attachments.id, id)));
    if (record && record.deletedAt !== null) return "deleted";
    const [existing] = await tx
      .select({ id: attachmentFiles.id })
      .from(attachmentFiles)
      .where(and(eq(attachmentFiles.userId, userId), eq(attachmentFiles.id, id)));
    if (existing) return "stored";
    const [{ used }] = await tx
      .select({ used: sql<string>`coalesce(sum(${attachmentFiles.size}), 0)` })
      .from(attachmentFiles)
      .where(eq(attachmentFiles.userId, userId));
    if (Number(used) + data.byteLength > limit) return "full";
    await tx.insert(attachmentFiles).values({ userId, id, type, size: data.byteLength, data });
    return "stored";
  });
}

export async function readFile(userId: string, id: string): Promise<{ type: string; data: Uint8Array } | null> {
  const db = await getDb();
  const [file] = await db
    .select({ type: attachmentFiles.type, data: attachmentFiles.data })
    .from(attachmentFiles)
    .where(and(eq(attachmentFiles.userId, userId), eq(attachmentFiles.id, id)));
  return file ?? null;
}

/** Frees the files of deleted attachments, in the transaction that records the deletes. */
export async function deleteFiles(tx: Database, userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.delete(attachmentFiles).where(and(eq(attachmentFiles.userId, userId), inArray(attachmentFiles.id, ids)));
}
