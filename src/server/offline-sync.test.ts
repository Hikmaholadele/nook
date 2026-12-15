import { beforeAll, describe, expect, it } from "vitest";
import { NookDB } from "@/lib/local/db";
import { live, remove, save, update } from "@/lib/local/repo";
import { syncFields, type Note } from "@/lib/model";
import { syncOnce, type Transport } from "@/lib/sync/client";
import { syncRequestSchema } from "@/lib/sync/schemas";
import { createUser } from "./auth/users";
import { resetDbForTests } from "./db/client";
import { syncForUser } from "./sync";

/**
 * End-to-end sync: two browser databases (fake IndexedDB) talking to the real
 * server sync logic on an in-memory Postgres. The transport round-trips JSON
 * and schema validation exactly like the HTTP endpoint does.
 */

let userId: string;
const transport: Transport = async (body) => {
  const parsed = syncRequestSchema.parse(JSON.parse(JSON.stringify(body)));
  return JSON.parse(JSON.stringify(await syncForUser(userId, parsed)));
};

const newNote = (title: string): Note => ({
  ...syncFields(),
  notebookId: null,
  title,
  content: `# ${title}`,
  pinned: false,
  archived: false,
});

let n = 0;
const device = () => new NookDB(`test-device-${++n}-${Math.random()}`);

beforeAll(async () => {
  resetDbForTests();
  userId = (await createUser({ email: "sync@example.com", name: "Sync", password: "password123" })).id;
}, 60_000);

describe("offline-first sync between devices", () => {
  it("moves offline edits from one device to another", async () => {
    const laptop = device();
    const phone = device();

    const [note] = await save(laptop, "notes", newNote("Written offline"));
    expect(await laptop.outbox.count()).toBe(1);

    const result = await syncOnce(laptop, transport);
    expect(result.pushed).toBe(1);
    expect(await laptop.outbox.count()).toBe(0);

    await syncOnce(phone, transport);
    expect((await phone.notes.get(note.id))?.title).toBe("Written offline");
  });

  it("resolves concurrent edits by last write wins on every device", async () => {
    const a = device();
    const b = device();
    const [note] = await save(a, "notes", newNote("Shared"));
    await syncOnce(a, transport);
    await syncOnce(b, transport);

    await update(a, "notes", note.id, { title: "Edited on A" });
    await new Promise((r) => setTimeout(r, 5));
    await update(b, "notes", note.id, { title: "Edited on B (later)" });

    // A syncs first, then B (whose edit is newer), then A again.
    await syncOnce(a, transport);
    await syncOnce(b, transport);
    await syncOnce(a, transport);

    expect((await a.notes.get(note.id))?.title).toBe("Edited on B (later)");
    expect((await b.notes.get(note.id))?.title).toBe("Edited on B (later)");
  });

  it("keeps a newer unsent local edit when an older server copy arrives", async () => {
    const a = device();
    const b = device();
    const [note] = await save(a, "notes", newNote("Race"));
    await syncOnce(a, transport);
    await syncOnce(b, transport);

    await update(a, "notes", note.id, { title: "A older" });
    await syncOnce(a, transport);
    await new Promise((r) => setTimeout(r, 5));
    await update(b, "notes", note.id, { title: "B newer, unsent" });

    // B pulls A's older edit but keeps its own newer one and pushes it.
    await syncOnce(b, transport);
    await syncOnce(a, transport);
    expect((await b.notes.get(note.id))?.title).toBe("B newer, unsent");
    expect((await a.notes.get(note.id))?.title).toBe("B newer, unsent");
  });

  it("propagates deletes", async () => {
    const a = device();
    const b = device();
    const [note] = await save(a, "notes", newNote("To delete"));
    await syncOnce(a, transport);
    await syncOnce(b, transport);
    await remove(b, "notes", [note.id]);
    await syncOnce(b, transport);
    await syncOnce(a, transport);
    const liveOnA = await live(a, "notes");
    expect(liveOnA.find((x) => x.id === note.id)).toBeUndefined();
  });

  it("is idempotent", async () => {
    const a = device();
    await save(a, "notes", newNote("Once"));
    await syncOnce(a, transport);
    const before = await a.notes.toArray();
    await syncOnce(a, transport);
    await syncOnce(a, transport);
    expect(await a.notes.toArray()).toEqual(before);
    expect(await a.outbox.count()).toBe(0);
  });
});
