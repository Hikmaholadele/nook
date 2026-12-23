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
 * per collection; `more` tells the client to call again.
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
    const out: ChangeSet = {};
    let more = false;
    let cursor = req.cursor;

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
      const records: Record<string, unknown>[] = [];
      if (lost.length > 0) {
        const rows = (await tx
          .select()
          .from(table)
          .where(and(eq(col(table, "userId"), userId), inArray(col(table, "id"), lost)))) as Row[];
        records.push(...rows.map(toRecord));
      }

      const pulled = (await tx
        .select()
        .from(table)
        .where(and(eq(col(table, "userId"), userId), gt(col(table, "seq"), req.cursor)))
        .orderBy(col(table, "seq"))
        .limit(PULL_LIMIT + 1)) as Row[];
      if (pulled.length > PULL_LIMIT) {
        more = true;
        pulled.length = PULL_LIMIT;
      }
      const answered = new Set(incoming.map((r) => r.id));
      for (const row of pulled) {
        if (!answered.has(row.id)) records.push(toRecord(row));
      }
      if (records.length > 0) (out as Record<string, unknown[]>)[name] = records;

      const last = pulled.at(-1);
      if (last) cursor = Math.max(cursor, last.seq);
    }

    // A truncated pull must not move the cursor past rows that were left out.
    if (more) cursor = await safeCursor(tx as unknown as Database, userId, req.cursor);

    return { cursor, changes: out, more };
  });
}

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

/**
 * When a pull is truncated, the next cursor must not pass any row that was
 * left out. Rows from all collections share one sequence, so take the first
 * PULL_LIMIT rows per collection and stop at the lowest "last row" among the
 * collections that were truncated.
 */
async function safeCursor(tx: Database, userId: string, from: number): Promise<number> {
  let safe = Number.MAX_SAFE_INTEGER;
  for (const name of COLLECTIONS) {
    const table = syncedTables[name] as unknown as PgTable;
    const rows = (await tx
      .select({ seq: col(table, "seq") })
      .from(table)
      .where(and(eq(col(table, "userId"), userId), gt(col(table, "seq"), from)))
      .orderBy(col(table, "seq"))
      .offset(PULL_LIMIT)
      .limit(1)) as { seq: number }[];
    // rows[0] is the first row NOT returned; everything below it was sent.
    if (rows[0]) safe = Math.min(safe, rows[0].seq - 1);
  }
  return safe === Number.MAX_SAFE_INTEGER ? from : Math.max(from, safe);
}
