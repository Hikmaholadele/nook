import { describe, expect, it } from "vitest";
import { createNote } from "../actions";
import { NookDB } from "./db";
import { onLocalChange, remove, update } from "./repo";

const fresh = () => new NookDB(`repo-${Math.random()}`);

describe("changes made at the same moment", () => {
  it("keeps both when two updates touch different fields", async () => {
    const db = fresh();
    const note = await createNote(db, { title: "Draft" });
    await Promise.all([
      update(db, "notes", note.id, { title: "Autosaved", content: "text" }),
      update(db, "notes", note.id, { pinned: true }),
    ]);
    expect(await db.notes.get(note.id)).toMatchObject({ title: "Autosaved", content: "text", pinned: true });
  });

  it.each([
    ["the save starts first", false],
    ["the delete starts first", true],
  ])("keeps the last text of a note deleted during an autosave when %s", async (_, deleteFirst) => {
    const db = fresh();
    const note = await createNote(db, { title: "Draft" });
    const steps = [
      () => update(db, "notes", note.id, { title: "Autosaved" }),
      () => remove(db, "notes", [note.id]),
    ];
    if (deleteFirst) steps.reverse();
    await Promise.all(steps.map((step) => step()));
    const after = await db.notes.get(note.id);
    expect(after?.title).toBe("Autosaved");
    expect(after?.deletedAt).not.toBeNull();
  });
});

describe("update and remove", () => {
  it("do nothing for records that do not exist", async () => {
    const db = fresh();
    let changes = 0;
    const stop = onLocalChange(() => changes++);
    expect(await update(db, "notes", "missing", { title: "x" })).toBeUndefined();
    await remove(db, "notes", ["missing"]);
    stop();
    expect(changes).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });
});
