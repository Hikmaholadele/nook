import { ACCOUNT_HEADER } from "../account";
import type { NookDB, OutboxEntry } from "../local/db";
import { COLLECTIONS, type AnyRecord, type CollectionName, type Note } from "../model";
import { mergeNote, sameNote } from "./note-merge";
import { collectionSchemas, type ChangeSet, type SyncRequest, type SyncResponse } from "./schemas";

/** Rough request-body budget; Vercel functions accept up to 4.5 MB. */
const MAX_BATCH_BYTES = 2_000_000;
const MAX_BATCH_RECORDS = 1_000;
const MAX_ROUNDS = 50;
/** Unconfirmed versions remembered per note; only grows while replies keep getting lost. */
const MAX_SENT = 50;

export type Transport = (body: SyncRequest) => Promise<SyncResponse>;

export class SyncAuthError extends Error {}

/** Syncs with the app's own /api/sync endpoint, for one account. */
export const httpTransport = (userId: string): Transport => async (body) => {
  const res = await fetch("/api/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json", [ACCOUNT_HEADER]: userId },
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

const encoder = new TextEncoder();
/** Size on the wire; characters outside ASCII take up to three times their length. */
const byteSize = (record: AnyRecord) => encoder.encode(JSON.stringify(record)).length;

/**
 * Collects queued local changes, staying within the request budget. Records
 * the server would refuse are left in the outbox and reported, because one of
 * them would otherwise fail the request and hold up everything else.
 */
async function collectBatch(db: NookDB): Promise<{
  changes: ChangeSet;
  noteBases: Record<string, number>;
  pushed: AnyRecord[];
  collections: CollectionName[];
  refused: AnyRecord[];
}> {
  const entries = await db.outbox.orderBy("key").toArray();
  const changes: Record<string, AnyRecord[]> = {};
  const noteBases: Record<string, number> = {};
  const sentNotes = new Map<string, number>();
  const pushed: AnyRecord[] = [];
  const collections: CollectionName[] = [];
  const refused: AnyRecord[] = [];
  let bytes = 0;
  for (const entry of entries) {
    if (pushed.length >= MAX_BATCH_RECORDS) break;
    const record = await db.coll(entry.collection).get(entry.id);
    if (!record) {
      await db.outbox.delete(entry.key);
      continue;
    }
    if (!collectionSchemas[entry.collection].safeParse(record).success) {
      refused.push(record);
      continue;
    }
    const size = byteSize(record);
    if (pushed.length > 0 && bytes + size > MAX_BATCH_BYTES) break;
    bytes += size;
    (changes[entry.collection] ??= []).push(record);
    pushed.push(record);
    collections.push(entry.collection);
    if (entry.collection === "notes") {
      if (entry.base) noteBases[record.id] = entry.base.updatedAt;
      sentNotes.set(entry.key, record.updatedAt);
    }
  }
  await rememberSent(db, sentNotes);
  return { changes: changes as ChangeSet, noteBases, pushed, collections, refused };
}

/** Records which versions of notes are about to be sent, in case the reply never arrives. */
async function rememberSent(db: NookDB, versions: Map<string, number>): Promise<void> {
  if (versions.size === 0) return;
  await db.transaction("rw", db.outbox, async () => {
    const entries = (await db.outbox.bulkGet([...versions.keys()])).flatMap((entry) => {
      const version = entry && versions.get(entry.key);
      if (!entry || version === undefined || entry.sent?.includes(version)) return [];
      return [{ ...entry, sent: [...(entry.sent ?? []), version].slice(-MAX_SENT) }];
    });
    await db.outbox.bulkPut(entries);
  });
}

/**
 * Settles the server's version of a note against unsent edits on this device.
 * Returns the copy made when both rewrote the same lines, if any.
 */
async function receiveNote(db: NookDB, entry: OutboxEntry, local: Note, remote: Note): Promise<Note | null> {
  const accept = async () => {
    await db.notes.put(remote);
    await db.outbox.delete(entry.key);
  };
  const keepLocal = () => db.outbox.put({ ...entry, base: remote, sent: [] });

  // Already accounted for: a repeated or late reply.
  if (entry.base && remote.updatedAt <= entry.base.updatedAt) return null;
  if (remote.updatedAt === local.updatedAt) await accept();
  // Our own earlier version coming back: the local note already builds on it.
  else if (entry.sent?.includes(remote.updatedAt)) await keepLocal();
  else if (!entry.base) await (local.updatedAt > remote.updatedAt ? keepLocal() : accept());
  else {
    const { note, copy } = mergeNote(entry.base, local, remote);
    if (sameNote(note, remote)) await accept();
    else {
      await db.notes.put(note);
      await keepLocal();
    }
    if (copy) {
      await db.notes.put(copy);
      await db.outbox.put({ key: `notes:${copy.id}`, collection: "notes", id: copy.id, queuedAt: Date.now() });
    }
    return copy;
  }
  return null;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  /** Titles of the copies made of notes whose edits here and elsewhere could not be merged. */
  conflicts: string[];
  /** Changed records that are too large for the server and stay on this device. */
  refused: AnyRecord[];
}

/**
 * Runs one full sync: pushes every queued change and pulls until the server
 * has nothing more. Safe to call repeatedly; it is idempotent.
 *
 * Conflict rule on the client, mirroring the server:
 * - A record with no unsent local edits always takes the server's copy.
 * - A record with unsent local edits keeps the local copy only if it is
 *   newer; it will be pushed on the next round.
 * - Notes are the exception: unsent edits are merged with the server's copy
 *   (see note-merge.ts) and the result is pushed on the next round.
 */
export async function syncOnce(db: NookDB, transport: Transport): Promise<SyncResult> {
  let pushedTotal = 0;
  let pulledTotal = 0;
  const conflicts: string[] = [];
  let refused: AnyRecord[] = [];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const cursor = await getCursor(db);
    const { changes, noteBases, pushed, collections, ...batch } = await collectBatch(db);
    refused = batch.refused;
    const response = await transport({ cursor, changes, noteBases });
    pushedTotal += pushed.length;

    const tables = COLLECTIONS.map((c) => db.coll(c));
    await db.transaction("rw", [...tables, db.outbox, db.meta], async () => {
      const returned = new Set(COLLECTIONS.flatMap((c) => (response.changes[c] ?? []).map((r) => `${c}:${r.id}`)));
      // Clear outbox entries for accepted records that did not change while in
      // flight. The ones the server refused are in the reply, handled below.
      for (let i = 0; i < pushed.length; i++) {
        const sent = pushed[i];
        const name = collections[i];
        const key = `${name}:${sent.id}`;
        if (returned.has(key)) continue;
        const current = await db.coll(name).get(sent.id);
        if (current && current.updatedAt === sent.updatedAt) {
          await db.outbox.delete(key);
        } else if (name === "notes") {
          // Edited again meanwhile: those edits start from what was just accepted.
          const entry = await db.outbox.get(key);
          if (entry && (entry.base?.updatedAt ?? -1) < sent.updatedAt) {
            await db.outbox.put({ ...entry, base: sent as Note, sent: [] });
          }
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
        for (const [i, record] of incoming.entries()) {
          const local = locals[i];
          const entry = pending[i];
          if (name === "notes" && entry && local) {
            const copy = await receiveNote(db, entry, local as Note, record as Note);
            if (copy) conflicts.push(copy.title);
            pulledTotal++;
            continue;
          }
          if (entry && local && local.updatedAt > record.updatedAt) continue;
          accept.push(record);
          if (entry) settled.push(keys[i]);
        }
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

  return { pushed: pushedTotal, pulled: pulledTotal, conflicts, refused };
}
