import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import journal from "../../../../drizzle/meta/_journal.json";
import { secretKey } from "@/server/auth/session";
import { getDb, type Database } from "@/server/db/client";

/** The newest migration this build expects, as recorded by the migration script. */
const LATEST_MIGRATION = Math.max(...journal.entries.map((e) => e.when));

/** What keeps the site from working, or null. The reason is logged; the answer is public. */
async function findProblem(): Promise<Record<string, string> | null> {
  let db: Database;
  try {
    db = await getDb();
    await db.execute(sql`select 1`);
  } catch (err) {
    console.error("Health check: cannot reach the database.", err);
    return { database: "unreachable" };
  }
  try {
    const [row] = await db
      .select({ latest: sql<string | null>`max(created_at)` })
      .from(sql`drizzle.__drizzle_migrations`);
    // A newer database is fine: that is the state after going back to an earlier release.
    if (Number(row?.latest ?? 0) < LATEST_MIGRATION) throw new Error("Migrations are missing. Run `npm run db:migrate`.");
  } catch (err) {
    console.error("Health check: the database is not up to date.", err);
    return { database: "not migrated" };
  }
  try {
    secretKey();
  } catch (err) {
    console.error("Health check: sessions cannot be signed.", err);
    return { auth: "not configured" };
  }
  return null;
}

export async function GET() {
  const problem = await findProblem();
  return NextResponse.json(problem ? { status: "degraded", ...problem } : { status: "ok" }, {
    status: problem ? 503 : 200,
    headers: { "Cache-Control": "no-store" },
  });
}
