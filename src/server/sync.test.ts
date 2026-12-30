import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/sync/route";
import type { Note, Tag } from "@/lib/model";
import { SyncAuthError, httpTransport } from "@/lib/sync/client";
import { syncRequestSchema } from "@/lib/sync/schemas";
import { SESSION_COOKIE, signSession } from "./auth/session";
import { EmailTakenError, createUser, verifyCredentials } from "./auth/users";
import { resetDbForTests } from "./db/client";
import { MAX_RESPONSE_BYTES, PULL_LIMIT, syncForUser } from "./sync";

const note = (over: Partial<Note> = {}): Note => ({
  id: "n1",
  createdAt: 1000,
  updatedAt: 1000,
  deletedAt: null,
  notebookId: null,
  title: "Hello",
  content: "# Hello",
  pinned: false,
  archived: false,
  ...over,
});

let alice: string;
let bob: string;

beforeAll(async () => {
  resetDbForTests();
  alice = (await createUser({ email: "alice@example.com", name: "Alice", password: "correct horse" })).id;
  bob = (await createUser({ email: "bob@example.com", name: "Bob", password: "battery staple" })).id;
}, 60_000);

describe("accounts", () => {
  it("verifies the right password only", async () => {
    expect(await verifyCredentials("alice@example.com", "correct horse")).toMatchObject({ name: "Alice" });
    expect(await verifyCredentials("alice@example.com", "wrong password")).toBeNull();
    expect(await verifyCredentials("nobody@example.com", "correct horse")).toBeNull();
  });

  it("rejects a duplicate email", async () => {
    await expect(
      createUser({ email: "alice@example.com", name: "A2", password: "whatever1" }),
    ).rejects.toBeInstanceOf(EmailTakenError);
  });
});

describe("sync", () => {
  it("round-trips pushed records to another device", async () => {
    const first = await syncForUser(alice, { cursor: 0, changes: { notes: [note()] } });
    // The pushing device does not get its own write echoed back.
    expect(first.changes.notes).toBeUndefined();
    expect(first.cursor).toBeGreaterThan(0);

    const other = await syncForUser(alice, { cursor: 0, changes: {} });
    expect(other.changes.notes).toEqual([note()]);
    expect(other.more).toBe(false);

    const again = await syncForUser(alice, { cursor: other.cursor, changes: {} });
    expect(again.changes).toEqual({});
  });

  it("round-trips per-deck study options", async () => {
    const deck = {
      id: "deck-options",
      createdAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
      name: "Spanish",
      description: "",
      newPerDay: 5,
      reviewsPerDay: null,
      learningSteps: [1, 60, 1440],
      relearningSteps: [],
    };
    const before = await syncForUser(bob, { cursor: 0, changes: {} });
    await syncForUser(bob, { cursor: before.cursor, changes: { decks: [deck] } });
    const other = await syncForUser(bob, { cursor: before.cursor, changes: {} });
    expect(other.changes.decks).toEqual([deck]);
  });

  it("keeps the newest write and returns the winner to the loser", async () => {
    await syncForUser(alice, { cursor: 0, changes: { notes: [note({ id: "n2", updatedAt: 5000, title: "newer" })] } });
    const res = await syncForUser(alice, {
      cursor: 0,
      changes: { notes: [note({ id: "n2", updatedAt: 4000, title: "stale" })] },
    });
    const n2 = res.changes.notes?.find((n) => n.id === "n2");
    expect(n2?.title).toBe("newer");
  });

  it("syncs soft deletes", async () => {
    const before = await syncForUser(alice, { cursor: 0, changes: {} });
    await syncForUser(alice, {
      cursor: before.cursor,
      changes: { notes: [note({ updatedAt: 9000, deletedAt: 9000 })] },
    });
    const after = await syncForUser(alice, { cursor: before.cursor, changes: {} });
    expect(after.changes.notes).toEqual([note({ updatedAt: 9000, deletedAt: 9000 })]);
  });

  it("isolates users even when ids collide", async () => {
    await syncForUser(bob, { cursor: 0, changes: { notes: [note({ updatedAt: 99_999, title: "Bob's" })] } });
    const a = await syncForUser(alice, { cursor: 0, changes: {} });
    expect(a.changes.notes?.find((n) => n.id === "n1")?.title).toBe("Hello");
    const b = await syncForUser(bob, { cursor: 0, changes: {} });
    expect(b.changes.notes).toHaveLength(1);
  });

  it("pages through large pulls without skipping rows", async () => {
    const user = (await createUser({ email: "carol@example.com", name: "Carol", password: "password123" })).id;
    const tags: Tag[] = Array.from({ length: PULL_LIMIT + 120 }, (_, i) => ({
      id: `t${i}`,
      createdAt: i,
      updatedAt: i,
      deletedAt: null,
      name: `tag ${i}`,
      color: "slate",
    }));
    const notes = Array.from({ length: 30 }, (_, i) => note({ id: `note${i}` }));
    for (let i = 0; i < tags.length; i += 400) {
      await syncForUser(user, { cursor: 0, changes: { tags: tags.slice(i, i + 400) } });
    }
    await syncForUser(user, { cursor: 0, changes: { notes } });

    const seen = new Set<string>();
    let cursor = 0;
    let calls = 0;
    for (;;) {
      const res = await syncForUser(user, { cursor, changes: {} });
      for (const t of res.changes.tags ?? []) seen.add(`tag:${t.id}`);
      for (const n of res.changes.notes ?? []) seen.add(`note:${n.id}`);
      cursor = res.cursor;
      calls++;
      if (!res.more) break;
      expect(calls).toBeLessThan(10);
    }
    expect(calls).toBeGreaterThan(1);
    expect(seen.size).toBe(tags.length + notes.length);
  });

  it("splits a pull of long notes so no response is too big for the host", async () => {
    const user = (await createUser({ email: "dave@example.com", name: "Dave", password: "password123" })).id;
    // Two bytes per character, so sizes counted in characters would be wrong.
    const long = Array.from({ length: 5 }, (_, i) => note({ id: `long${i}`, content: "é".repeat(600_000) }));
    const tag: Tag = { id: "t", createdAt: 1, updatedAt: 1, deletedAt: null, name: "last", color: "slate" };
    for (const n of long) await syncForUser(user, { cursor: 0, changes: { notes: [n] } });
    await syncForUser(user, { cursor: 0, changes: { tags: [tag] } });

    const seen: string[] = [];
    let cursor = 0;
    for (let more = true; more; ) {
      const res = await syncForUser(user, { cursor, changes: {} });
      expect(Buffer.byteLength(JSON.stringify(res))).toBeLessThan(MAX_RESPONSE_BYTES + 1_000);
      for (const r of [...(res.changes.notes ?? []), ...(res.changes.tags ?? [])]) seen.push(r.id);
      expect(res.cursor).toBeGreaterThan(cursor);
      ({ cursor, more } = res);
    }
    expect(seen).toEqual([...long.map((n) => n.id), "t"]);
  });
});

describe("request validation", () => {
  it("rejects malformed records", () => {
    const bad = syncRequestSchema.safeParse({ cursor: 0, changes: { notes: [{ id: "x" }] } });
    expect(bad.success).toBe(false);
  });

  it("strips unknown fields such as a forged user id", () => {
    const parsed = syncRequestSchema.parse({
      cursor: 0,
      changes: { notes: [{ ...note(), userId: "someone-else" }] },
    });
    expect(parsed.changes.notes?.[0]).not.toHaveProperty("userId");
  });
});

describe("sync endpoint", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("refuses a tab that is still open on another account", async () => {
    // Bob signed in: the browser sends his session from every tab.
    const cookie = `${SESSION_COOKIE}=${await signSession({ userId: bob, version: 1 })}`;
    vi.stubGlobal("fetch", (path: string, init: { method: string; headers: Record<string, string>; body: string }) =>
      POST(new NextRequest(`http://nook.test${path}`, { ...init, headers: { ...init.headers, host: "nook.test", cookie } })),
    );
    const push = { cursor: 0, changes: { notes: [note({ id: "from-a-tab" })] } };
    const bobsNote = async () => (await syncForUser(bob, { cursor: 0, changes: {} })).changes.notes?.find((n) => n.id === "from-a-tab");

    await expect(httpTransport(alice)(push)).rejects.toBeInstanceOf(SyncAuthError);
    expect(await bobsNote()).toBeUndefined();
    await httpTransport(bob)(push);
    expect(await bobsNote()).toBeDefined();
  });
});
