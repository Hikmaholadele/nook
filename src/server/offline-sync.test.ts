import { beforeAll, describe, expect, it } from "vitest";
import { NookDB } from "@/lib/local/db";
import { live, remove, save, update } from "@/lib/local/repo";
import { createBackup, restoreBackup } from "@/lib/backup/backup";
import { answerCard, createCards, createDeck, deleteDeck, deleteNote, emptyTrash, listDecks, saveNoteText } from "@/lib/actions";
import { restoreText, versionsOf } from "@/lib/note-versions";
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

  it("gives a title edited on two devices the later value everywhere", async () => {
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

  it("does not undo newer changes when a backup is restored on a device that has not synced yet", async () => {
    const a = device();
    const [edited, trashed, lost] = await save(a, "notes", ["Old title", "Trashed later", "Only in the backup"].map(newNote));
    await a.outbox.delete(`notes:${lost.id}`);
    await syncOnce(a, transport);
    const backup = await createBackup(a);
    await new Promise((r) => setTimeout(r, 5));
    await update(a, "notes", edited.id, { title: "New title" });
    await remove(a, "notes", [trashed.id]);
    await syncOnce(a, transport);

    const fresh = device();
    await restoreBackup(fresh, backup);
    await syncOnce(fresh, transport);
    const other = device();
    await syncOnce(other, transport);
    for (const db of [fresh, other]) {
      expect((await db.notes.get(edited.id))?.title).toBe("New title");
      expect((await db.notes.get(trashed.id))?.deletedAt).not.toBeNull();
      expect((await db.notes.get(lost.id))?.title).toBe("Only in the backup");
    }
    expect(await fresh.outbox.count()).toBe(0);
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

describe("changes the server would refuse", () => {
  it("syncs everything else and reports a note that is too long", async () => {
    const laptop = device();
    const phone = device();
    const [long] = await save(laptop, "notes", { ...newNote("Too long"), content: "x".repeat(1_000_001) });
    const [fine] = await save(laptop, "notes", newNote("Fine"));

    const result = await syncOnce(laptop, transport);
    expect(result.refused.map((r) => r.id)).toEqual([long.id]);
    await syncOnce(phone, transport);
    expect((await phone.notes.get(fine.id))?.title).toBe("Fine");
    expect(await phone.notes.get(long.id)).toBeUndefined();

    await update(laptop, "notes", long.id, { content: "short" });
    expect((await syncOnce(laptop, transport)).refused).toEqual([]);
    expect(await laptop.outbox.count()).toBe(0);
    await syncOnce(phone, transport);
    expect((await phone.notes.get(long.id))?.content).toBe("short");
  });

  it("accepts text with characters Postgres cannot store", async () => {
    const laptop = device();
    const phone = device();
    const [note] = await save(laptop, "notes", { ...newNote("NUL"), content: "a\0b" });
    await syncOnce(laptop, transport);
    expect(await laptop.outbox.count()).toBe(0);
    await syncOnce(phone, transport);
    expect((await phone.notes.get(note.id))?.content).toBe("ab");
  });

  it("measures uploads in bytes, not characters", async () => {
    const laptop = device();
    await save(laptop, "notes", Array.from({ length: 4 }, (_, i) => ({ ...newNote(`${i}`), content: "語".repeat(450_000) })));
    const sizes: number[] = [];
    await syncOnce(laptop, (body) => {
      sizes.push(Buffer.byteLength(JSON.stringify(body)));
      return transport(body);
    });
    expect(Math.max(...sizes)).toBeLessThan(2_100_000);
    expect(await laptop.outbox.count()).toBe(0);
  });
});

describe("edits to one note on two devices", () => {
  const pause = () => new Promise((r) => setTimeout(r, 5));

  /** Two devices that both have a synced note with this content. */
  async function pair(content: string) {
    const a = device();
    const b = device();
    const [note] = await save(a, "notes", { ...newNote("Shared"), content });
    await syncOnce(a, transport);
    await syncOnce(b, transport);
    const settle = async () => {
      const results = [];
      for (const db of [a, b, a]) results.push(await syncOnce(db, transport));
      expect(await a.outbox.count()).toBe(0);
      expect(await b.outbox.count()).toBe(0);
      const [onA, onB] = [await a.notes.get(note.id), await b.notes.get(note.id)];
      expect(onA).toEqual(onB);
      return { note: onA!, conflicts: results.flatMap((r) => r.conflicts) };
    };
    const copies = async (db: NookDB) =>
      (await live(db, "notes")).filter((n) => n.title === "Shared (conflict copy)" && n.createdAt >= note.createdAt);
    return { a, b, id: note.id, settle, copies };
  }

  it("keeps different fields changed on each", async () => {
    const { a, b, id, settle } = await pair("text");
    await update(a, "notes", id, { pinned: true });
    await update(b, "notes", id, { title: "Renamed" });
    await update(b, "notes", id, { content: "more text" });
    const { note, conflicts } = await settle();
    expect(note).toMatchObject({ pinned: true, title: "Renamed", content: "more text" });
    expect(conflicts).toEqual([]);
  });

  it("merges text, also when the edit that syncs last was made first", async () => {
    const { a, b, id, settle, copies } = await pair("- [ ] one\n- [ ] two");
    await update(b, "notes", id, { content: "- [x] one\n- [ ] two" });
    await pause();
    await update(a, "notes", id, { content: "- [ ] one\n- [x] two\n- [ ] three" });
    const { note } = await settle();
    expect(note.content).toBe("- [x] one\n- [x] two\n- [ ] three");
    expect(await copies(a)).toEqual([]);
  });

  it("keeps the other version as one copy on every device when the same line changed", async () => {
    const { a, b, id, settle, copies } = await pair("draft");
    await update(a, "notes", id, { content: "from A" });
    await pause();
    await update(b, "notes", id, { content: "from B" });
    const { note, conflicts } = await settle();
    expect(note.content).toBe("from B");
    expect(conflicts).toEqual(["Shared (conflict copy)"]);
    for (const db of [a, b]) expect((await copies(db)).map((n) => n.content)).toEqual(["from A"]);
  });

  it("does not mistake its own edit for someone else's when a reply is lost", async () => {
    const { a, id, settle, copies } = await pair("draft");
    const lossy: Transport = async (body) => {
      await transport(body);
      throw new TypeError("connection lost");
    };
    await update(a, "notes", id, { content: "draft 1" });
    await expect(syncOnce(a, lossy)).rejects.toThrow("connection lost");
    await update(a, "notes", id, { content: "draft 2" });
    const { note, conflicts } = await settle();
    expect(note.content).toBe("draft 2");
    expect(conflicts).toEqual([]);
    expect(await copies(a)).toEqual([]);
  });

  it("merges edits made while a sync is in flight", async () => {
    const { a, b, id, settle } = await pair("one\ntwo");
    await update(a, "notes", id, { content: "ONE\ntwo" });
    let typed = false;
    await syncOnce(a, async (body) => {
      const reply = await transport(body);
      if (!typed) {
        typed = true;
        await update(a, "notes", id, { content: "ONE!\ntwo" });
      }
      return reply;
    });
    await update(b, "notes", id, { content: "one\nTWO" });
    const { note, conflicts } = await settle();
    expect(note.content).toBe("ONE!\nTWO");
    expect(conflicts).toEqual([]);
  });

  it("does not write back older text from an editor that was open during a sync", async () => {
    const { a, b, id, settle } = await pair("one\ntwo");
    await update(b, "notes", id, { content: "one\nTWO" });
    await syncOnce(b, transport);
    await syncOnce(a, transport); // A's editor still shows the old text
    const typed = { title: "Shared", content: "ONE\ntwo" };
    const stored = await saveNoteText(a, id, { title: "Shared", content: "one\ntwo" }, typed);
    expect(stored).toEqual({ title: "Shared", content: "ONE\nTWO", conflict: false });
    expect((await settle()).note.content).toBe("ONE\nTWO");
  });

  it("still accepts pushes from clients that do not send what they started from", async () => {
    const { a, b, id } = await pair("draft");
    const old: Transport = ({ cursor, changes }) => transport({ cursor, changes });
    await update(a, "notes", id, { content: "from A" });
    await syncOnce(a, transport);
    await pause();
    await update(b, "notes", id, { content: "from an old client" });
    await syncOnce(b, old);
    await syncOnce(a, transport);
    expect((await a.notes.get(id))?.content).toBe("from an old client");
  });
});

describe("a deck deleted on one device while another is offline", () => {
  /** A deck with two cards on both devices. */
  async function pair() {
    const a = device();
    const b = device();
    const deck = await createDeck(a, `Verbs ${Math.random()}`);
    const cards = await createCards(a, deck.id, ["one", "two"].map((front) => ({ front, back: "x" })));
    await syncOnce(a, transport);
    await syncOnce(b, transport);
    const settle = async () => {
      for (const db of [a, b, a]) await syncOnce(db, transport);
    };
    const shown = async (db: NookDB) => (await listDecks(db)).filter((d) => d.id === deck.id).length;
    const fronts = async (db: NookDB) =>
      (await live(db, "cards")).filter((c) => c.deckId === deck.id).map((c) => c.front);
    return { a, b, deck, cards, settle, shown, fronts };
  }

  it("is gone everywhere when nothing was done with it", async () => {
    const { a, b, deck, settle, shown, fronts } = await pair();
    await deleteDeck(a, deck.id);
    await settle();
    for (const db of [a, b]) {
      expect(await shown(db)).toBe(0);
      expect(await fronts(db)).toEqual([]);
    }
  });

  it("still shows the cards added or studied meanwhile, and can be deleted again", async () => {
    const { a, b, deck, cards, settle, shown, fronts } = await pair();
    await deleteDeck(a, deck.id);
    await new Promise((r) => setTimeout(r, 5));
    await createCards(b, deck.id, [{ front: "three", back: "x" }]);
    await answerCard(b, cards[0], 3, 1000);
    await settle();
    for (const db of [a, b]) {
      expect(await shown(db)).toBe(1);
      expect((await fronts(db)).sort()).toEqual(["one", "three"]);
    }

    await deleteDeck(a, deck.id);
    await settle();
    for (const db of [a, b]) {
      expect(await shown(db)).toBe(0);
      expect(await fronts(db)).toEqual([]);
    }
  });
});

describe("version history", () => {
  it("reaches other devices, and is erased there when the trash is emptied", async () => {
    const laptop = device();
    const phone = device();
    const [note] = await save(laptop, "notes", { ...newNote("Essay"), createdAt: 1 });
    await saveNoteText(laptop, note.id, note, { title: "Essay", content: "Rewritten" });
    await syncOnce(laptop, transport);
    await syncOnce(phone, transport);

    const [version] = await versionsOf(phone, note.id);
    expect(version).toMatchObject({ title: "Essay", content: "# Essay", savedAt: note.updatedAt });
    await restoreText(phone, note.id, version);
    await syncOnce(phone, transport);
    await syncOnce(laptop, transport);
    expect((await laptop.notes.get(note.id))?.content).toBe("# Essay");
    expect(await versionsOf(laptop, note.id)).toHaveLength(2);

    await deleteNote(laptop, note.id);
    await emptyTrash(laptop);
    await syncOnce(laptop, transport);
    await syncOnce(phone, transport);
    const left = await phone.noteVersions.where("noteId").equals(note.id).toArray();
    expect(left.map((v) => v.content + v.title)).toEqual(["", ""]);
  });

  it("accepts text with characters Postgres cannot store", async () => {
    const laptop = device();
    const phone = device();
    await save(laptop, "noteVersions", { ...syncFields(), noteId: "nul", title: "", content: "a\0b", savedAt: 1 });
    await syncOnce(laptop, transport);
    await syncOnce(phone, transport);
    expect((await versionsOf(phone, "nul")).map((v) => v.content)).toEqual(["ab"]);
  });
});
