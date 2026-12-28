import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { getDb, resetDbForTests } from "./db/client";

beforeEach(() => {
  resetDbForTests();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function health() {
  const res = await GET();
  return { status: res.status, body: await res.json() };
}

it("is ok with a migrated database and a secret", async () => {
  expect(await health()).toEqual({ status: 200, body: { status: "ok" } });
});

it("reports a missing database", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DATABASE_URL", "");
  expect(await health()).toEqual({ status: 503, body: { status: "degraded", database: "unreachable" } });
});

it("reports missing migrations", async () => {
  const db = await getDb();
  await db.execute(sql`delete from drizzle.__drizzle_migrations where created_at = (select max(created_at) from drizzle.__drizzle_migrations)`);
  expect((await health()).body).toEqual({ status: "degraded", database: "not migrated" });
  await db.execute(sql`drop table drizzle.__drizzle_migrations`);
  expect(await health()).toEqual({ status: 503, body: { status: "degraded", database: "not migrated" } });
});

it("accepts a database newer than the release", async () => {
  const db = await getDb();
  await db.execute(sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('later', 9999999999999)`);
  expect((await health()).status).toBe(200);
});

it("reports a missing or short secret without giving it away", async () => {
  await getDb();
  vi.stubEnv("NODE_ENV", "production");
  for (const secret of ["", "too-short"]) {
    vi.stubEnv("AUTH_SECRET", secret);
    expect(await health()).toEqual({ status: 503, body: { status: "degraded", auth: "not configured" } });
  }
});
