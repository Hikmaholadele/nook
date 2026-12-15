import type { NookDB } from "../local/db";
import { COLLECTIONS, type AnyRecord, type CollectionName } from "../model";
import type { ChangeSet, SyncResponse } from "./schemas";

/** Rough request-body budget; Vercel functions accept up to 4.5 MB. */
const MAX_BATCH_BYTES = 2_000_000;
const MAX_BATCH_RECORDS = 1_000;
const MAX_ROUNDS = 50;

export type Transport = (body: { cursor: number; changes: ChangeSet }) => Promise<SyncResponse>;

export class SyncAuthError extends Error {}

/** Default transport: POST to the app's own /api/sync endpoint. */
export const httpTransport: Transport = async (body) => {
  const res = await fetch("/api/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new SyncAuthError("Signed out");
  if (!res.ok) throw new Error(`Sync failed with HTTP ${res.status}`);
  return (await res.json()) as SyncResponse;
};

export async function getCursor(db: NookDB): Promise<number> {
  return ((await db.meta.get("cursor"))?.value as number | undefined) ?? 0;
}

/** Collects queued local changes, staying within the request budget. */
async function collectBatch(db: NookDB): Promise<{ changes: ChangeSet; pushed: AnyRecord[]; collections: CollectionName[] }> {
  const entries = await db.outbox.orderBy("key").toArray();
  const changes: Record<string, AnyRecord[]> = {};
  const pushed: AnyRecord[] = [];
  const collections: CollectionName[] = [];
  let bytes = 0;
  for (const entry of entries) {
    if (pushed.length >= MAX_BATCH_RECORDS) break;
    const record = await db.coll(entry.collection).get(entry.id);
    if (!record) {
      await db.outbox.delete(entry.key);
      continue;
    }
    const size = JSON.stringify(record).length;
    if (pushed.length > 0 && bytes + size > MAX_BATCH_BYTES) break;
    bytes += size;
    (changes[entry.collection] ??= []).push(record);
    pushed.push(record);
    collections.push(entry.collection);
  }
  return { changes: changes as ChangeSet, pushed, collections };
}

export interface SyncResult {
  pushed: number;
  pulled: number;
}

/**
 * Runs one full sync: pushes every queued change and pulls until the server
 * has nothing more. Safe to call repeatedly; it is idempotent.
 *
 * Conflict rule on the client, mirroring the server:
 * - A record with no unsent local edits always takes the server's copy.
 * - A record with unsent local edits keeps the local copy only if it is
 *   newer; it will be pushed on the next round.
 */
export async function syncOnce(db: NookDB, transport: Transport = httpTransport): Promise<SyncResult> {
  let pushedTotal = 0;
  let pulledTotal = 0;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const cursor = await getCursor(db);
    const { changes, pushed, collections } = await collectBatch(db);
    const response = await transport({ cursor, changes });
    pushedTotal += pushed.length;

    const tables = COLLECTIONS.map((c) => db.coll(c));
    await db.transaction("rw", [...tables, db.outbox, db.meta], async () => {
      // Clear outbox entries for records that did not change while in flight.
      for (let i = 0; i < pushed.length; i++) {
        const sent = pushed[i];
        const name = collections[i];
        const current = await db.coll(name).get(sent.id);
        if (current && current.updatedAt === sent.updatedAt) {
          await db.outbox.delete(`${name}:${sent.id}`);
        }
      }

      for (const name of COLLECTIONS) {
        const incoming = (response.changes[name] ?? []) as AnyRecord[];
        if (incoming.length === 0) continue;
        const table = db.coll(name);
        const locals = await table.bulkGet(incoming.map((r) => r.id));
        const keys = incoming.map((r) => `${name}:${r.id}`);
        const pending = await db.outbox.bulkGet(keys);
        const accept: AnyRecord[] = [];
        const settled: string[] = [];
        incoming.forEach((record, i) => {
          const local = locals[i];
          if (pending[i] && local && local.updatedAt > record.updatedAt) return;
          accept.push(record);
          if (pending[i]) settled.push(keys[i]);
        });
        await (table as unknown as { bulkPut(r: AnyRecord[]): Promise<unknown> }).bulkPut(accept);
        await db.outbox.bulkDelete(settled);
        pulledTotal += accept.length;
      }

      await db.meta.put({ key: "cursor", value: response.cursor });
      await db.meta.put({ key: "lastSyncedAt", value: Date.now() });
    });

    const remaining = await db.outbox.count();
    if (!response.more && remaining === 0) break;
    if (!response.more && pushed.length === 0) break;
  }

  return { pushed: pushedTotal, pulled: pulledTotal };
}
