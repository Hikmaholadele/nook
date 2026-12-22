import { describe, expect, it } from "vitest";
import {
  createNote,
  createNotebook,
  deleteNote,
  deleteNotebook,
  emptyTrash,
  ensureTag,
  restoreNote,
  setNoteTags,
} from "./actions";
import { NookDB } from "./local/db";
import { live, update } from "./local/repo";
import { archiveNotes, moveNotes, pinNotes, restoreNotes, retagNotes, trashNotes } from "./note-bulk";

const fresh = () => new NookDB(`bulk-${Math.random()}`);
const tagsOf = async (db: NookDB, noteId: string) =>
  (await live(db, "noteTags")).filter((l) => l.noteId === noteId).map((l) => l.tagId).sort();

describe("bulk note changes", () => {
  it("files notes into a notebook, skipping deleted ones, and undoes to where each came from", async () => {
    const db = fresh();
    const work = await createNotebook(db, "Work");
    const home = await createNotebook(db, "Home");
    const one = await createNote(db, { title: "One" });
    const two = await createNote(db, { title: "Two", notebookId: home.id });
    const there = await createNote(db, { title: "There", notebookId: work.id });
    const gone = await createNote(db, { title: "Gone" });
    await deleteNote(db, gone.id);
    await db.outbox.clear();

    const { count, undo } = await moveNotes(db, [one.id, two.id, there.id, gone.id, "missing"], work.id);
    expect(count).toBe(2);
    expect((await db.notes.get(one.id))?.notebookId).toBe(work.id);
    expect((await db.notes.get(gone.id))?.notebookId).toBeNull();
    // Only the notes that changed are queued for sync.
    expect((await db.outbox.toArray()).map((o) => o.id).sort()).toEqual([one.id, two.id].sort());

    await undo();
    expect((await db.notes.get(one.id))?.notebookId).toBeNull();
    expect((await db.notes.get(two.id))?.notebookId).toBe(home.id);
    expect((await db.notes.get(there.id))?.notebookId).toBe(work.id);

    expect((await moveNotes(db, [two.id], null)).count).toBe(1);
    await deleteNotebook(db, work.id);
    expect((await moveNotes(db, [one.id], work.id)).count).toBe(0);
  });

  it("keeps edits made between a change and its undo", async () => {
    const db = fresh();
    const a = await createNote(db, { title: "A" });
    const b = await createNote(db, { title: "B" });
    await update(db, "notes", b.id, { pinned: true });

    const { count, undo } = await pinNotes(db, [a.id, b.id], true);
    expect(count).toBe(1);
    await update(db, "notes", a.id, { title: "A, edited", archived: true });
    await undo();
    expect(await db.notes.get(a.id)).toMatchObject({ title: "A, edited", archived: true, pinned: false });
    expect((await db.notes.get(b.id))?.pinned).toBe(true);
  });

  it("archives and unarchives", async () => {
    const db = fresh();
    const a = await createNote(db, { title: "A" });
    expect((await archiveNotes(db, [a.id], true)).count).toBe(1);
    expect((await archiveNotes(db, [a.id], true)).count).toBe(0);
    expect((await archiveNotes(db, [a.id], false)).count).toBe(1);
    expect((await db.notes.get(a.id))?.archived).toBe(false);
  });

  it("trashes and restores notes with their tags, but never brings back emptied ones", async () => {
    const db = fresh();
    const a = await createNote(db, { title: "A" });
    const b = await createNote(db, { title: "B" });
    const tag = await ensureTag(db, "exam");
    await setNoteTags(db, a.id, [tag.id]);

    const first = await trashNotes(db, [a.id, b.id]);
    expect(first.count).toBe(2);
    expect(await live(db, "notes")).toHaveLength(0);
    await first.undo();
    expect(await live(db, "notes")).toHaveLength(2);
    expect(await tagsOf(db, a.id)).toEqual([tag.id]);

    const second = await trashNotes(db, [a.id, b.id]);
    expect((await restoreNotes(db, [b.id])).count).toBe(1);
    expect(await emptyTrash(db)).toBe(1);
    await second.undo();
    expect((await restoreNotes(db, [a.id])).count).toBe(0);
    expect((await live(db, "notes")).map((n) => n.id)).toEqual([b.id]);
    expect(await live(db, "noteTags")).toHaveLength(0);
  });

  it("undoes trashing a note that was still blank", async () => {
    const db = fresh();
    const blank = await createNote(db);
    const { count, undo } = await trashNotes(db, [blank.id]);
    expect(count).toBe(1);
    await undo();
    expect((await live(db, "notes")).map((n) => n.id)).toEqual([blank.id]);
  });

  it("adds and removes tags without touching the others, and undoes only what it changed", async () => {
    const db = fresh();
    const a = await createNote(db, { title: "A" });
    const b = await createNote(db, { title: "B" });
    const [x, y, z] = await Promise.all(["x", "y", "z"].map((n) => createTag(db, n)));
    await setNoteTags(db, a.id, [x, z]);
    await setNoteTags(db, b.id, [y]);

    const { count, undo } = await retagNotes(db, [a.id, b.id], { add: [x], remove: [y] });
    expect(count).toBe(1);
    expect(await tagsOf(db, a.id)).toEqual([x, z].sort());
    expect(await tagsOf(db, b.id)).toEqual([x]);

    await undo();
    expect(await tagsOf(db, a.id)).toEqual([x, z].sort());
    expect(await tagsOf(db, b.id)).toEqual([y]);
    expect((await retagNotes(db, [a.id], { add: [x] })).count).toBe(0);
  });
});

describe("a single trashed note", () => {
  it("gets its tags back when restored", async () => {
    const db = fresh();
    const note = await createNote(db, { title: "A" });
    const tag = await createTag(db, "keep");
    await setNoteTags(db, note.id, [tag]);
    await deleteNote(db, note.id);
    await restoreNote(db, note.id);
    expect(await tagsOf(db, note.id)).toEqual([tag]);
  });
});

async function createTag(db: NookDB, name: string): Promise<string> {
  return (await ensureTag(db, name)).id;
}
