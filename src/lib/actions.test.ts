import { describe, expect, it } from "vitest";
import {
  answerCard,
  createDeck,
  createNote,
  createNotebook,
  deleteNotebook,
  deleteTag,
  descendantIds,
  ensureTag,
  generateCardsFromNote,
  isSafeUrl,
  moveNotebook,
  moveNotebookByKey,
  moveNotes,
  placeNotebooks,
  normaliseUrl,
  saveBookmark,
  setNoteTags,
  undoAnswer,
  wouldCycle,
} from "./actions";
import { NookDB } from "./local/db";
import { live } from "./local/repo";
import { schedulerConfigFor } from "./srs/deck-options";

const fresh = () => new NookDB(`actions-${Math.random()}`);

describe("moving notebooks and notes", () => {
  it("reorders and nests notebooks, refusing cycles", async () => {
    const db = fresh();
    const a = await createNotebook(db, "A");
    const b = await createNotebook(db, "B");
    const c = await createNotebook(db, "C");
    const order = async (parentId: string | null) =>
      (await live(db, "notebooks"))
        .filter((n) => n.parentId === parentId)
        .sort((x, y) => x.sortOrder - y.sortOrder)
        .map((n) => n.name);

    expect(await moveNotebook(db, c.id, a.id, "before")).toHaveLength(1);
    expect(await order(null)).toEqual(["C", "A", "B"]);

    expect(await moveNotebook(db, b.id, a.id, "inside")).toEqual([{ id: b.id, parentId: a.id, sortOrder: 1 }]);
    expect(await order(a.id)).toEqual(["B"]);
    expect(await moveNotebook(db, a.id, b.id, "inside")).toEqual([]);
    expect(await moveNotebook(db, a.id, b.id, "after")).toEqual([]);

    const undo = { id: b.id, parentId: a.id, sortOrder: 1 };
    expect(await moveNotebookByKey(db, b.id, "out")).toHaveLength(1);
    expect(await order(null)).toEqual(["C", "A", "B"]);
    expect(await moveNotebookByKey(db, c.id, "up")).toEqual([]);

    // Undo restores the earlier placement.
    expect(await placeNotebooks(db, [undo])).toEqual([undo]);
    expect(await order(a.id)).toEqual(["B"]);
    expect(await db.outbox.where("collection").equals("notebooks").count()).toBe(3);
  });

  it("files notes into a notebook and back to Unfiled", async () => {
    const db = fresh();
    const work = await createNotebook(db, "Work");
    const one = await createNote(db, { title: "One" });
    const two = await createNote(db, { title: "Two", notebookId: work.id });
    const gone = await createNote(db, { title: "Gone" });
    await db.notes.update(gone.id, { deletedAt: Date.now() });

    expect(await moveNotes(db, [one.id, two.id, gone.id, "missing"], work.id)).toBe(1);
    expect((await db.notes.get(one.id))?.notebookId).toBe(work.id);
    expect((await db.notes.get(gone.id))?.notebookId).toBeNull();

    expect(await moveNotes(db, [one.id], null)).toBe(1);
    expect((await db.notes.get(one.id))?.notebookId).toBeNull();

    await deleteNotebook(db, work.id);
    expect(await moveNotes(db, [one.id], work.id)).toBe(0);
  });
});

describe("notebooks", () => {
  it("nests notebooks and detects cycles", async () => {
    const db = fresh();
    const work = await createNotebook(db, "Work");
    const proj = await createNotebook(db, "Projects", work.id);
    const deep = await createNotebook(db, "Deep", proj.id);
    const all = await live(db, "notebooks");
    expect([...descendantIds(work.id, all)].sort()).toEqual([work.id, proj.id, deep.id].sort());
    expect(wouldCycle(work.id, deep.id, all)).toBe(true);
    expect(wouldCycle(deep.id, null, all)).toBe(false);
  });

  it("keeps notes when their notebook is deleted", async () => {
    const db = fresh();
    const work = await createNotebook(db, "Work");
    const sub = await createNotebook(db, "Sub", work.id);
    await createNote(db, { title: "In sub", notebookId: sub.id });
    expect(await deleteNotebook(db, work.id)).toBe(1);
    expect(await live(db, "notebooks")).toHaveLength(0);
    const [note] = await live(db, "notes");
    expect(note.notebookId).toBeNull();
  });
});

describe("tags", () => {
  it("reuses tags case-insensitively and sets note tags exactly", async () => {
    const db = fresh();
    const a = await ensureTag(db, "#Rust");
    expect((await ensureTag(db, "rust")).id).toBe(a.id);
    const b = await ensureTag(db, "wasm");
    const note = await createNote(db, { title: "x" });

    await setNoteTags(db, note.id, [a.id, b.id]);
    await setNoteTags(db, note.id, [b.id]);
    let links = (await live(db, "noteTags")).filter((l) => l.noteId === note.id);
    expect(links.map((l) => l.tagId)).toEqual([b.id]);

    // Re-adding a removed tag revives the same link record.
    await setNoteTags(db, note.id, [a.id, b.id]);
    links = (await live(db, "noteTags")).filter((l) => l.noteId === note.id);
    expect(links).toHaveLength(2);
    expect(await db.noteTags.count()).toBe(2);

    await deleteTag(db, a.id);
    links = (await live(db, "noteTags")).filter((l) => l.noteId === note.id);
    expect(links.map((l) => l.tagId)).toEqual([b.id]);
  });
});

describe("flashcards", () => {
  it("generates cards from a note once", async () => {
    const db = fresh();
    const deck = await createDeck(db, "Bio");
    const note = await createNote(db, { content: "Cell :: Unit of life\nQ: DNA?\nA: Genetic code" });
    expect(await generateCardsFromNote(db, note, deck.id)).toBe(2);
    expect(await generateCardsFromNote(db, note, deck.id)).toBe(0);
    const cards = await live(db, "cards");
    expect(cards.map((c) => c.front).sort()).toEqual(["Cell", "DNA?"]);
    expect(cards.every((c) => c.noteId === note.id && c.state === "new")).toBe(true);
  });

  it("answers a card, logs the review, and can undo it", async () => {
    const db = fresh();
    const deck = await createDeck(db, "Deck");
    const note = await createNote(db, { content: "a :: b" });
    await generateCardsFromNote(db, note, deck.id);
    const [card] = await live(db, "cards");

    const { card: answered, logId } = await answerCard(db, card, 4, 3200);
    expect(answered.state).toBe("review");
    const [log] = await live(db, "reviewLogs");
    expect(log).toMatchObject({ cardId: card.id, rating: 4, stateBefore: "new", durationMs: 3200 });

    expect(logId).toBe(log.id);
    await undoAnswer(db, card, logId);
    expect((await db.cards.get(card.id))?.state).toBe("new");
    expect(await live(db, "reviewLogs")).toHaveLength(0);
  });

  it("schedules an answer with the deck's learning steps", async () => {
    const db = fresh();
    const deck = await createDeck(db, "Deck");
    const note = await createNote(db, { content: "a :: b" });
    await generateCardsFromNote(db, note, deck.id);
    const [card] = await live(db, "cards");
    const config = schedulerConfigFor({ ...deck, learningSteps: [5, 120] });
    const now = 1_800_000_000_000;
    const { card: answered } = await answerCard(db, card, 3, 1000, now, config);
    expect(answered).toMatchObject({ state: "learning", step: 1, due: now + 120 * 60_000 });
  });
});

describe("bookmarks", () => {
  it("normalises urls, defaults the title and dedupes tags", async () => {
    const db = fresh();
    const b = await saveBookmark(db, {
      url: "www.example.com/a",
      title: " ",
      description: "",
      tags: ["#read", "read", " "],
      notebookId: null,
    });
    expect(b).toMatchObject({ url: "https://www.example.com/a", title: "example.com", tags: ["read"] });
  });

  it("only treats http(s) links as safe", () => {
    expect(normaliseUrl("javascript:alert(1)")).toBe("javascript:alert(1)");
    expect(isSafeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeUrl("https://x.y")).toBe(true);
  });
});
