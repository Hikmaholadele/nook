import { describe, expect, it } from "vitest";
import { syncFields, type Note } from "./model";
import { isNoteSort, sortNotes } from "./note-sort";

const note = (title: string, fields: Partial<Note> = {}): Note => ({
  ...syncFields(1000),
  notebookId: null,
  title,
  content: "",
  pinned: false,
  archived: false,
  ...fields,
});
const titles = (notes: Note[]) => notes.map((n) => n.title || n.content);

describe("sortNotes", () => {
  it("orders by last edit or creation, newest first", () => {
    const notes = [
      note("old, edited last", { createdAt: 1, updatedAt: 30 }),
      note("new", { createdAt: 3, updatedAt: 10 }),
      note("middle", { createdAt: 2, updatedAt: 20 }),
    ];
    expect(titles(sortNotes(notes, "updated"))).toEqual(["old, edited last", "middle", "new"]);
    expect(titles(sortNotes(notes, "created"))).toEqual(["new", "middle", "old, edited last"]);
  });

  it("orders titles as people read them: numbers by value, ignoring case and accents", () => {
    const notes = ["Lecture 10", "zebra", "Étude", "lecture 2", "Exam", "apple"].map((t) => note(t));
    expect(titles(sortNotes(notes, "title"))).toEqual(["apple", "Étude", "Exam", "lecture 2", "Lecture 10", "zebra"]);
  });

  it("orders an untitled note by the first line shown for it", () => {
    const notes = [note("Cells"), note("", { content: "## Botany\n\nPlants" }), note("Atoms")];
    expect(titles(sortNotes(notes, "title"))).toEqual(["Atoms", "## Botany\n\nPlants", "Cells"]);
  });

  it("puts the note edited last first among equal titles", () => {
    const notes = [note("Plan", { id: "a", updatedAt: 1 }), note("plan", { id: "b", updatedAt: 2 })];
    expect(sortNotes(notes, "title").map((n) => n.id)).toEqual(["b", "a"]);
  });

  it("keeps pinned notes first in every order and leaves the input alone", () => {
    const notes = [note("a", { createdAt: 9, updatedAt: 9 }), note("z", { createdAt: 1, updatedAt: 1, pinned: true })];
    for (const sort of ["updated", "created", "title"] as const) {
      expect(titles(sortNotes(notes, sort))).toEqual(["z", "a"]);
    }
    expect(titles(notes)).toEqual(["a", "z"]);
  });
});

it("recognises only the orders there are", () => {
  expect(["updated", "created", "title", "toString", "", null, 1].map(isNoteSort)).toEqual([
    true, true, true, false, false, false, false,
  ]);
});
