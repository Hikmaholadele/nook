import { describe, expect, it } from "vitest";
import type { Note } from "../model";
import { mergeNote, sameNote } from "./note-merge";

const base: Note = {
  id: "n1",
  createdAt: 1,
  updatedAt: 10,
  deletedAt: null,
  notebookId: null,
  title: "Plan",
  content: "one\ntwo",
  pinned: false,
  archived: false,
};
const edit = (updatedAt: number, over: Partial<Note>): Note => ({ ...base, ...over, updatedAt });

describe("mergeNote", () => {
  it("keeps changes to different fields and gives the result a later time than both", () => {
    const { note, copy } = mergeNote(base, edit(20, { content: "one\ntwo\nthree" }), edit(30, { pinned: true, title: "Trip" }));
    expect(note).toMatchObject({ content: "one\ntwo\nthree", pinned: true, title: "Trip", updatedAt: 31 });
    expect(copy).toBeNull();
  });

  it("lets the later edit win a field both changed", () => {
    const a = edit(20, { title: "Earlier", notebookId: "x" });
    const b = edit(30, { title: "Later", notebookId: "y" });
    expect(mergeNote(base, a, b).note).toMatchObject({ title: "Later", notebookId: "y" });
    expect(mergeNote(base, b, a).note).toMatchObject({ title: "Later", notebookId: "y" });
  });

  it("keeps the earlier text as a copy when both rewrote the same line", () => {
    const local = edit(20, { content: "one\nmine", pinned: true });
    const remote = edit(30, { content: "one\ntheirs", notebookId: "x" });
    const { note, copy } = mergeNote(base, local, remote, 99);
    expect(note).toMatchObject({ id: "n1", content: "one\ntheirs", pinned: true, notebookId: "x" });
    expect(copy).toMatchObject({
      title: "Plan (conflict copy)",
      content: "one\nmine",
      notebookId: "x",
      pinned: false,
      createdAt: 99,
    });
    expect(copy?.id).not.toBe("n1");
  });

  it("names the copy of an untitled note after its first line, within the title limit", () => {
    const { copy } = mergeNote(base, edit(20, { title: "", content: "# Mine" }), edit(30, { content: "theirs" }));
    expect(copy?.title).toBe("Mine (conflict copy)");
    const long = mergeNote(base, edit(20, { title: "x".repeat(500), content: "a" }), edit(30, { content: "b" }));
    expect(long.copy?.title).toHaveLength(500);
  });

  it("restores a deleted note that was written in afterwards, but not one edited before", () => {
    const deleted = edit(20, { deletedAt: 20 });
    expect(mergeNote(base, edit(30, { content: "one\ntwo!" }), deleted).note.deletedAt).toBeNull();
    const before = mergeNote(base, edit(15, { content: "one\ntwo!" }), deleted).note;
    expect(before).toMatchObject({ deletedAt: 20, content: "one\ntwo!" });
    expect(mergeNote(base, edit(30, { pinned: true }), deleted).note.deletedAt).toBe(20);
  });

  it("does not bring back text from an emptied trash", () => {
    const emptied = edit(30, { deletedAt: 25, title: "", content: "" });
    const { note, copy } = mergeNote(base, edit(20, { content: "one\ntwo!" }), emptied);
    expect(note).toMatchObject({ deletedAt: 25, title: "", content: "" });
    expect(copy).toBeNull();
  });
});

it("sameNote ignores when a version was saved", () => {
  expect(sameNote(base, edit(50, {}))).toBe(true);
  expect(sameNote(base, edit(10, { pinned: true }))).toBe(false);
});
