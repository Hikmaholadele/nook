import type { CollectionName, Collections } from "../model";
import type { NookDB } from "./db";

type Listener = () => void;
const listeners = new Set<Listener>();

/** Subscribe to local writes (used to schedule a background sync). */
export function onLocalChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() {
  for (const l of listeners) l();
}

/** A timestamp that is always later than the record's previous one. */
function bump(previous: number | undefined): number {
  const now = Date.now();
  return previous !== undefined && previous >= now ? previous + 1 : now;
}

/**
 * Creates or updates records and queues them for sync, atomically.
 * `updatedAt` is set here; callers never manage sync bookkeeping.
 */
export async function save<K extends CollectionName>(
  db: NookDB,
  collection: K,
  records: Collections[K] | Collections[K][],
): Promise<Collections[K][]> {
  const list = Array.isArray(records) ? records : [records];
  const table = db.coll(collection);
  const saved = await db.transaction("rw", table, db.outbox, async () => {
    const existing = await table.bulkGet(list.map((r) => r.id));
    const out = list.map((r, i) => ({ ...r, updatedAt: bump(existing[i]?.updatedAt) }));
    await table.bulkPut(out);
    const queuedAt = Date.now();
    await db.outbox.bulkPut(
      out.map((r) => ({ key: `${collection}:${r.id}`, collection, id: r.id, queuedAt })),
    );
    return out;
  });
  notify();
  return saved;
}

/**
 * Applies a partial update to an existing record. Reading and writing share a
 * transaction, so a change made elsewhere at the same moment (a pin during an
 * autosave, or an incoming sync) is not overwritten with the older copy.
 */
export async function update<K extends CollectionName>(
  db: NookDB,
  collection: K,
  id: string,
  changes: Partial<Collections[K]>,
): Promise<Collections[K] | undefined> {
  return db.transaction("rw", db.coll(collection), db.outbox, async () => {
    const current = await db.coll(collection).get(id);
    if (!current) return undefined;
    const [saved] = await save(db, collection, { ...current, ...changes, id });
    return saved;
  });
}

/** Soft-deletes records so the deletion can sync to other devices. */
export async function remove<K extends CollectionName>(
  db: NookDB,
  collection: K,
  ids: string[],
): Promise<void> {
  await db.transaction("rw", db.coll(collection), db.outbox, async () => {
    const current = (await db.coll(collection).bulkGet(ids)).filter(
      (r): r is Collections[K] => r !== undefined && r.deletedAt === null,
    );
    if (current.length === 0) return;
    const now = Date.now();
    await save(
      db,
      collection,
      current.map((r) => ({ ...r, deletedAt: now })),
    );
  });
}

/** All non-deleted records of a collection. */
export async function live<K extends CollectionName>(
  db: NookDB,
  collection: K,
): Promise<Collections[K][]> {
  return db
    .coll(collection)
    .filter((r) => r.deletedAt === null)
    .toArray();
}
