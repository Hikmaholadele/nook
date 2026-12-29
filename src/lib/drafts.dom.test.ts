// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { createNote, deleteNote, emptyTrash, saveNoteText } from "./actions";
import { dropAllDrafts, keepDraft, recoverDrafts } from "./drafts";
import { NookDB } from "./local/db";
import type { Note } from "./model";

let db: NookDB;
let note: Note;
const stored = async () => (await db.notes.get(note.id))!;

beforeEach(async () => {
  localStorage.clear();
  db = new NookDB(`drafts-${Math.random()}`);
  note = await createNote(db, { title: "Trip", content: "one\ntwo\nthree" });
});

const text = (content: string) => ({ title: "Trip", content });

it("saves a draft on the next visit, merged with changes made since", async () => {
  keepDraft(db, note.id, note, text("one\ntwo\nthree!"));
  await saveNoteText(db, note.id, note, text("ONE\ntwo\nthree"));
  await recoverDrafts(db);
  expect((await stored()).content).toBe("ONE\ntwo\nthree!");
  expect(localStorage).toHaveLength(0);
});

it("changes nothing when the draft had been saved after all", async () => {
  keepDraft(db, note.id, note, text("one\ntwo\nthree!"));
  await saveNoteText(db, note.id, note, text("one\ntwo\nthree!"));
  const before = await stored();
  await recoverDrafts(db);
  expect(await stored()).toEqual(before);
  expect(await db.notes.count()).toBe(1);
  expect(localStorage).toHaveLength(0);
});

it("keeps a draft that cannot be saved, and still handles the others", async () => {
  const other = await createNote(db, { title: "Other", content: "a" });
  keepDraft(db, note.id, note, text("changed"));
  keepDraft(db, other.id, other, { title: "Other", content: "a b" });
  const get = db.notes.get.bind(db.notes);
  const failing = vi.spyOn(db.notes, "get").mockImplementation(((id: string) =>
    id === note.id ? Promise.reject(new Error("disk full")) : get(id)) as never);
  await recoverDrafts(db);
  failing.mockRestore();
  expect((await db.notes.get(other.id))?.content).toBe("a b");
  expect(localStorage).toHaveLength(1);

  await recoverDrafts(db);
  expect((await stored()).content).toBe("changed");
  expect(localStorage).toHaveLength(0);
});

it("does not bring back a note emptied from the trash, and ignores a damaged draft", async () => {
  await deleteNote(db, note.id);
  await emptyTrash(db);
  keepDraft(db, note.id, note, text("one\ntwo\nthree!"));
  localStorage.setItem(`nook:draft:${db.name}:damaged`, "{");
  await recoverDrafts(db);
  expect(await stored()).toMatchObject({ title: "", content: "" });
  expect(localStorage).toHaveLength(0);
});

it("leaves the drafts of other accounts and other settings alone", async () => {
  const other = new NookDB(`drafts-other-${Math.random()}`);
  keepDraft(other, "n", note, text("theirs"));
  keepDraft(db, note.id, note, text("mine"));
  localStorage.setItem("nook:theme", "dark");
  dropAllDrafts(db);
  await recoverDrafts(db);
  expect(Object.keys(localStorage).sort()).toEqual([`nook:draft:${other.name}:n`, "nook:theme"]);
  expect((await stored()).content).toBe("one\ntwo\nthree");
});
