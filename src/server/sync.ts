import "server-only";
import { and, eq, getTableColumns, gt, inArray, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { COLLECTIONS, type CollectionName } from "@/lib/model";
import type { ChangeSet, SyncRequest, SyncResponse } from "@/lib/sync/schemas";
import { deleteFiles } from "./attachments";
import { getDb, type Database } from "./db/client";
import { syncedTables } from "./db/schema";

/** Most records returned per collection in one pull. */
export const PULL_LIMIT = 500;
/**
 * Rough size limit of one response. Vercel functions fail above 4.5 MB, which
 * a few hundred long notes would pass well before PULL_LIMIT does. Leaves room
 * for the largest single note.
 */
export const MAX_RESPONSE_BYTES = 3_000_000;

type Row = Record<string, unknown> & { id: string; seq: number };

/** Strips server-only columns before a row goes back to the client. */
function toRecord(row: Row): Record<string, unknown> {
  const record: Record<string, unknown> = { ...row };
  delete record.userId;
  delete record.seq;
  return record;
}

/**
 * Applies a client's pushed changes and returns everything the client has not
 * seen yet.
 *
 * Push: each record is upserted only if it is newer than the stored copy
 * (last write wins on `updatedAt`). A pushed record that loses is returned in
 * the response so the client adopts the winner. A note pushed with the version
 * its edits started from is refused if the stored note has changed since, and
 * returned the same way, so the client can merge the two and push again.
 *
 * Pull: rows whose `seq` is above the client's cursor, oldest first, capped
 * per collection and by total size; `more` tells the client to call again.
 *
 * The whole exchange runs in one transaction holding a per-user advisory
 * lock, so a user's writes are serialised and a pull never skips a sequence
 * number that commits later.
 */
export async function syncForUser(userId: string, req: SyncRequest): Promise<SyncResponse> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);

    const applied = new Map<CollectionName, Set<string>>();
    const out: Partial<Record<CollectionName, Record<string, unknown>[]>> = {};
    const pulls: { name: CollectionName; row: Row; answered: boolean }[] = [];
    /** Rows after this one were left out, so the client has to ask again. */
    let cutoff = Infinity;
    let bytes = 0;

    for (const name of COLLECTIONS) {
      const incoming = (req.changes[name] ?? []) as { id: string }[];
      const table = syncedTables[name] as unknown as PgTable & Record<string, never>;
      const stale = name === "notes" ? await staleNotes(tx as unknown as Database, userId, req) : new Set<string>();
      const accepted = incoming.filter((r) => !stale.has(r.id));
      const won = await pushCollection(tx as unknown as Database, table, userId, accepted);
      applied.set(name, won);
      if (name === "attachments") {
        const deleted = (req.changes.attachments ?? []).filter((r) => r.deletedAt !== null && won.has(r.id));
        await deleteFiles(tx as unknown as Database, userId, deleted.map((r) => r.id));
      }

      const lost = incoming.map((r) => r.id).filter((id) => !won.has(id));
      if (lost.length > 0) {
        const rows = (await tx
          .select()
          .from(table)
          .where(and(eq(col(table, "userId"), userId), inArray(col(table, "id"), lost)))) as Row[];
        out[name] = rows.map(toRecord);
        bytes += byteSize(out[name]);
      }

      const pulled = (await tx
        .select()
        .from(table)
        .where(and(eq(col(table, "userId"), userId), gt(col(table, "seq"), req.cursor)))
        .orderBy(col(table, "seq"))
        .limit(PULL_LIMIT + 1)) as Row[];
      if (pulled.length > PULL_LIMIT) {
        pulled.length = PULL_LIMIT;
        cutoff = Math.min(cutoff, pulled[PULL_LIMIT - 1].seq);
      }
      const answered = new Set(incoming.map((r) => r.id));
      for (const row of pulled) pulls.push({ name, row, answered: answered.has(row.id) });
    }

    // All collections share one sequence, so going through it in order and
    // stopping anywhere never moves the cursor past a row that was left out.
    let cursor = req.cursor;
    pulls.sort((a, b) => a.row.seq - b.row.seq);
    for (const { name, row, answered } of pulls) {
      if (row.seq > cutoff) break;
      if (!answered) {
        const record = toRecord(row);
        const size = byteSize(record);
        if (bytes > 0 && bytes + size > MAX_RESPONSE_BYTES) {
          cutoff = cursor;
          break;
        }
        bytes += size;
        (out[name] ??= []).push(record);
      }
      cursor = row.seq;
    }

    return { cursor, changes: out as ChangeSet, more: cutoff !== Infinity };
  });
}

const byteSize = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function col(table: PgTable, key: string) {
  return (getTableColumns(table) as Record<string, ReturnType<typeof getTableColumns>[string]>)[key];
}

/** Ids of pushed notes that were edited from a version the server no longer has. */
async function staleNotes(tx: Database, userId: string, req: SyncRequest): Promise<Set<string>> {
  const bases = new Map(Object.entries(req.noteBases ?? {}));
  const ids = (req.changes.notes ?? []).map((n) => n.id).filter((id) => bases.has(id));
  if (ids.length === 0) return new Set();
  const { notes } = syncedTables;
  const rows = await tx
    .select({ id: notes.id, updatedAt: notes.updatedAt })
    .from(notes)
    .where(and(eq(notes.userId, userId), inArray(notes.id, ids)));
  return new Set(rows.filter((r) => r.updatedAt !== bases.get(r.id)).map((r) => r.id));
}

async function pushCollection(
  tx: Database,
  table: PgTable,
  userId: string,
  records: { id: string }[],
): Promise<Set<string>> {
  if (records.length === 0) return new Set();
  const columns = getTableColumns(table);
  const set: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(columns)) {
    if (key === "userId" || key === "id" || key === "seq") continue;
    set[key] = sql.raw(`excluded."${column.name}"`);
  }
  set.seq = sql`nextval('sync_seq')`;

  const values = records.map((r) => ({ ...r, userId }));
  const updatedAt = columns.updatedAt;
  const rows = (await tx
    .insert(table)
    .values(values as never)
    .onConflictDoUpdate({
      target: [columns.userId, columns.id],
      set,
      setWhere: sql`excluded."updated_at" > ${updatedAt}`,
    })
    .returning({ id: columns.id })) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}
