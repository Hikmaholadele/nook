import { describe, expect, it } from "vitest";
import { createNote, deleteNote, emptyTrash, saveNoteText } from "./actions";
import { attachmentMarkdown } from "./attachments/refs";
import { UNUSED_GRACE_MS, addAttachments, removeUnusedAttachments } from "./attachments/store";
import { createBackup, parseBackup, restoreBackup } from "./backup/backup";
import { NookDB } from "./local/db";
import { live, save } from "./local/repo";
import { syncFields, type Note, type NoteVersion } from "./model";
import {
  LARGE_CUT,
  MAX_HISTORY_CHARS,
  MAX_VERSIONS,
  VERSION_INTERVAL_MS,
  describeChanges,
  eraseHistory,
  keepVersion,
  restoreText,
  surplus,
  undoErase,
  versionsOf,
} from "./note-versions";

const fresh = () => new NookDB(`versions-${Math.random()}`);
const texts = async (db: NookDB, id: string) => (await versionsOf(db, id)).map((v) => v.content);

/** A note that has existed for a while. */
async function oldNote(db: NookDB, content: string): Promise<Note> {
  const note = await createNote(db, { title: "Note", content });
  const [saved] = await save(db, "notes", { ...note, createdAt: note.createdAt - VERSION_INTERVAL_MS });
  return saved;
}

async function edit(db: NookDB, id: string, content: string) {
  const current = (await db.notes.get(id))!;
  await saveNoteText(db, id, current, { title: current.title, content });
}

describe("keeping versions", () => {
  it("keeps the text from before an editing session, not every autosave", async () => {
    const db = fresh();
    const note = await oldNote(db, "first");
    await edit(db, note.id, "first draft");
    await edit(db, note.id, "first draft, longer");
    const versions = await versionsOf(db, note.id);
    expect(versions).toMatchObject([{ content: "first", title: "Note", savedAt: note.updatedAt }]);
  });

  it("keeps another one once the last is ten minutes old, whichever way the clock is off", async () => {
    const db = fresh();
    const note = await oldNote(db, "one");
    const now = Date.now();
    await keepVersion(db, note, { title: "", content: "x" }, now);
    const two = { ...note, content: "two", updatedAt: note.updatedAt + 1 };
    await keepVersion(db, two, { title: "", content: "x" }, now + VERSION_INTERVAL_MS - 1);
    expect(await texts(db, note.id)).toEqual(["one"]);
    await keepVersion(db, two, { title: "", content: "x" }, now + VERSION_INTERVAL_MS);
    expect(await texts(db, note.id)).toEqual(["two", "one"]);
    await keepVersion(db, { ...two, content: "three" }, { title: "", content: "x" }, now - VERSION_INTERVAL_MS);
    expect(await texts(db, note.id)).toContain("three");
  });

  it("starts no history while a new note is first written", async () => {
    const db = fresh();
    const note = await createNote(db);
    await edit(db, note.id, "H");
    await edit(db, note.id, "Hello");
    expect(await texts(db, note.id)).toEqual([]);
  });

  it("always keeps text that a large deletion removes", async () => {
    const db = fresh();
    const long = "x".repeat(LARGE_CUT);
    const note = await createNote(db, { content: long });
    await edit(db, note.id, "");
    expect(await texts(db, note.id)).toEqual([long]);
  });

  it("skips blank texts and ones it already has", async () => {
    const db = fresh();
    const note = await oldNote(db, "same");
    const later = Date.now() + VERSION_INTERVAL_MS;
    await keepVersion(db, { ...note, title: " ", content: "\n" }, note, later);
    await keepVersion(db, note, { title: "", content: "" }, later);
    await keepVersion(db, note, { title: "", content: "" }, later + 2 * VERSION_INTERVAL_MS);
    expect(await texts(db, note.id)).toEqual(["same"]);
  });
});

describe("limits", () => {
  const version = (savedAt: number, content = "x"): NoteVersion => ({
    ...syncFields(),
    noteId: "n",
    title: "",
    content,
    savedAt,
  });

  it("drops the versions closest together, never the newest or the oldest", () => {
    const list = Array.from({ length: MAX_VERSIONS }, (_, i) => version(i * 100));
    const crowded = version(2_010);
    expect(surplus(list)).toEqual([]);
    expect(surplus([...list, crowded])).toEqual([crowded]);
    const newest = version((MAX_VERSIONS - 1) * 100 + 1);
    expect(surplus([...list, newest]).map((v) => v.savedAt)).not.toContain(newest.savedAt);
  });

  it("limits the size of all versions together but keeps at least one", () => {
    const half = "x".repeat(MAX_HISTORY_CHARS / 2);
    expect(surplus([version(1, half), version(2, half)])).toEqual([]);
    expect(surplus([version(1, half), version(2, half), version(3, half)])).toHaveLength(1);
    expect(surplus([version(1, half + half + "x")])).toEqual([]);
  });
});

describe("restoring and deleting", () => {
  it("brings back a version and keeps the text it replaces, whatever its age", async () => {
    const db = fresh();
    const note = await oldNote(db, "good");
    await edit(db, note.id, "worse");
    const [version] = await versionsOf(db, note.id);
    const replaced = await restoreText(db, note.id, version);
    expect((await db.notes.get(note.id))?.content).toBe("good");
    expect(await texts(db, note.id)).toEqual(["worse", "good"]);

    await restoreText(db, note.id, replaced!);
    expect((await db.notes.get(note.id))?.content).toBe("worse");
    expect(await versionsOf(db, note.id)).toHaveLength(2);
  });

  it("clears the text of deleted versions, and can undo that", async () => {
    const db = fresh();
    const note = await oldNote(db, "secret");
    await edit(db, note.id, "public");
    const erased = await eraseHistory(db, [note.id]);
    expect((await db.noteVersions.toArray()).map((v) => v.content)).toEqual([""]);
    // Typing on does not start the history again right away.
    await edit(db, note.id, "public!");
    expect(await texts(db, note.id)).toEqual([]);
    await undoErase(db, erased);
    expect(await texts(db, note.id)).toEqual(["secret"]);
  });

  it("goes with its note when the trash is emptied, also if it synced in later", async () => {
    const db = fresh();
    const kept = await oldNote(db, "kept");
    await edit(db, kept.id, "kept!");
    const gone = await oldNote(db, "gone");
    await edit(db, gone.id, "gone!");
    await deleteNote(db, gone.id);
    await emptyTrash(db);
    expect((await live(db, "noteVersions")).map((v) => v.content)).toEqual(["kept"]);

    await save(db, "noteVersions", { ...syncFields(), noteId: gone.id, title: "", content: "late", savedAt: 1 });
    await emptyTrash(db);
    expect((await live(db, "noteVersions")).map((v) => v.content)).toEqual(["kept"]);
  });
});

it("keeps images that only an earlier version shows, until that version is gone", async () => {
  const db = fresh();
  const image = { data: new Uint8Array([1]).buffer, type: "image/png" as const, width: 1, height: 1 };
  const [attachment] = await addAttachments(db, [{ name: "a.png", image }]);
  const note = await oldNote(db, attachmentMarkdown(attachment.id, "a.png"));
  await edit(db, note.id, "no image");
  const now = Date.now() + UNUSED_GRACE_MS + 1_000;
  expect(await removeUnusedAttachments(db, { now })).toBe(0);
  await eraseHistory(db, [note.id]);
  expect(await removeUnusedAttachments(db, { now })).toBe(1);
});

it("is part of backups, and older backups without it still load", async () => {
  const db = fresh();
  const note = await oldNote(db, "before");
  await edit(db, note.id, "after");
  const backup = await createBackup(db);
  const other = fresh();
  await restoreBackup(other, parseBackup(JSON.stringify(backup)));
  expect(await texts(other, note.id)).toEqual(["before"]);

  const older = JSON.parse(JSON.stringify(backup));
  delete older.data.noteVersions;
  expect(parseBackup(JSON.stringify(older)).data.noteVersions).toEqual([]);
});

describe("describing changes", () => {
  const show = (a: string, b: string) =>
    describeChanges(a, b).map((r) =>
      r.type === "skipped" ? `(${r.count})` : `${{ same: " ", added: "+", removed: "-" }[r.type]}${r.text}`,
    );

  it("shows changed lines with a little context and leaves out the rest", () => {
    const lines = Array.from({ length: 12 }, (_, i) => `${i}`);
    const after = lines.with(5, "five").join("\n");
    expect(show(lines.join("\n"), after)).toEqual(["(3)", " 3", " 4", "-5", "+five", " 6", " 7", "(4)"]);
  });

  it("does not replace a single line with a longer note about it", () => {
    expect(show("a\nb\nc\nd", "a\nb\nc\nD")).toEqual([" a", " b", " c", "-d", "+D"]);
  });

  it("is empty for equal texts", () => expect(show("a\nb", "a\nb")).toEqual([]));
});
