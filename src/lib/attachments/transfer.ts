import { ACCOUNT_HEADER } from "../account";
import type { NookDB } from "../local/db";
import { SyncAuthError } from "../sync/client";
import { live } from "../local/repo";

/** Moves image files between this device and the server. */
export interface FileTransport {
  /** `error` says why the server refused the file, e.g. storage is full. */
  upload(id: string, type: string, data: ArrayBuffer): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Null when the server does not have the file (yet). */
  download(id: string): Promise<ArrayBuffer | null>;
}

export const httpFileTransport = (userId: string): FileTransport => ({
  async upload(id, type, data) {
    const res = await fetch(`/api/attachments/${id}`, {
      method: "PUT",
      headers: { "Content-Type": type, [ACCOUNT_HEADER]: userId },
      credentials: "same-origin",
      body: data,
    });
    if (res.status === 401) throw new SyncAuthError("Signed out");
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: body?.error ?? `Image upload failed with HTTP ${res.status}` };
  },
  async download(id) {
    const res = await fetch(`/api/attachments/${id}`, { headers: { [ACCOUNT_HEADER]: userId }, credentials: "same-origin" });
    if (res.status === 401) throw new SyncAuthError("Signed out");
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Image download failed with HTTP ${res.status}`);
    return res.arrayBuffer();
  },
});

export interface FileSyncResult {
  uploaded: number;
  downloaded: number;
  /** First upload the server refused, if any. Those files stay queued. */
  error: string | null;
}

/**
 * Sends image files that have not reached the server and fetches the ones
 * missing on this device. Runs after the records have synced, so a refused
 * image never holds up notes. Files never change once stored under an id, so
 * there are no conflicts, and an interrupted run simply continues next time.
 */
export async function syncFiles(db: NookDB, transport: FileTransport): Promise<FileSyncResult> {
  const result: FileSyncResult = { uploaded: 0, downloaded: 0, error: null };
  const attachments = new Map((await live(db, "attachments")).map((a) => [a.id, a]));

  // Drop files whose attachment was deleted, here or on another device. Files
  // and records are written together, so a file without a live record is stale.
  const held = await db.files.toCollection().primaryKeys();
  const stale = held.filter((id) => !attachments.has(id));
  if (stale.length > 0) {
    await db.transaction("rw", db.attachments, db.files, async () => {
      const records = await db.attachments.bulkGet(stale);
      await db.files.bulkDelete(stale.filter((_, i) => records[i]?.deletedAt !== null));
    });
  }

  for (const id of await db.files.where("uploaded").equals(0).primaryKeys()) {
    const record = attachments.get(id);
    const file = record && (await db.files.get(id));
    if (!record || !file) continue;
    const sent = await transport.upload(id, record.type, file.data);
    if (sent.ok) {
      await db.files.update(id, { uploaded: 1 });
      result.uploaded++;
    } else {
      result.error ??= sent.error;
    }
  }

  const present = new Set(held);
  for (const id of attachments.keys()) {
    if (present.has(id)) continue;
    const data = await transport.download(id);
    if (!data) continue;
    await db.transaction("rw", db.attachments, db.files, async () => {
      // It may have been deleted while downloading.
      if ((await db.attachments.get(id))?.deletedAt === null) await db.files.put({ id, data, uploaded: 1 });
    });
    result.downloaded++;
  }
  return result;
}
