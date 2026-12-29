import { describe, expect, it } from "vitest";
import {
  answerCard,
  createCards,
  createDeck,
  createNote,
  createNotebook,
  deleteDeck,
  deleteNote,
  deleteNotebook,
  deleteTag,
  descendantIds,
  emptyTrash,
  ensureTag,
  generateCardsFromNote,
  isSafeUrl,
  listDecks,
  moveNotebook,
  moveNotebookByKey,
  placeNotebooks,
  normaliseUrl,
  restoreNote,
  saveBookmark,
  saveNoteText,
  setNoteTags,
  skipCard,
  undoAnswer,
  wouldCycle,
} from "./actions";
import { NookDB } from "./local/db";
import { live, remove, update } from "./local/repo";
import { schedulerConfigFor } from "./srs/deck-options";

const fresh = () => new NookDB(`actions-${Math.random()}`);
/** Lets work that is under way get a little further. */
const turns = async (n: number) => {
  for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve));
};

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

  it("keeps an edit saved while the note's notebook is being deleted", async () => {
    for (let delay = 0; delay < 12; delay++) {
      const db = fresh();
      const work = await createNotebook(db, "Work");
      const note = await createNote(db, { title: "Plan", content: "old", notebookId: work.id });
      const deleting = deleteNotebook(db, work.id);
      await turns(delay);
      await saveNoteText(db, note.id, { title: "Plan", content: "old" }, { title: "Plan", content: "new" });
      await deleting;
      expect(await db.notes.get(note.id)).toMatchObject({ content: "new", notebookId: null });
    }
  });

  it("deletes only what the sidebar shows inside, when two devices put notebooks inside each other", async () => {
    const db = fresh();
    const one = await createNotebook(db, "One");
    const two = await createNotebook(db, "Two", one.id);
    await placeNotebooks(db, [{ id: one.id, parentId: two.id, sortOrder: 1 }]);
    const [top, inside] = one.id < two.id ? [one, two] : [two, one];
    await deleteNotebook(db, inside.id);
    expect((await live(db, "notebooks")).map((n) => n.id)).toEqual([top.id]);
  });
});

it("does not empty a note that is restored while the trash is being emptied", async () => {
  for (let delay = 0; delay < 12; delay++) {
    const db = fresh();
    const note = await createNote(db, { title: "Keep", content: "me" });
    await deleteNote(db, note.id);
    const emptying = emptyTrash(db);
    await turns(delay);
    await restoreNote(db, note.id);
    await emptying;
    // Whichever came first, the restore is never undone.
    expect((await db.notes.get(note.id))?.deletedAt).toBeNull();
  }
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

it("keeps an edit or deletion that arrives from another device during a review", async () => {
  const db = fresh();
  const deck = await createDeck(db, "D");
  const [shown] = await createCards(db, deck.id, [{ front: "Q", back: "A" }]);
  await update(db, "cards", shown.id, { back: "Better answer" });

  const { card: answered, logId } = await answerCard(db, shown, 4, 1000);
  expect(answered).toMatchObject({ back: "Better answer", state: "review" });

  await update(db, "cards", shown.id, { front: "Better question" });
  await undoAnswer(db, shown, logId);
  expect(await db.cards.get(shown.id)).toMatchObject({ front: "Better question", back: "Better answer", state: "new", reps: 0 });

  await remove(db, "cards", [shown.id]);
  await undoAnswer(db, shown, null);
  expect(await live(db, "cards")).toEqual([]);
});

it("skips a card until tomorrow without changing its schedule, and undoes it", async () => {
  const db = fresh();
  const deck = await createDeck(db, "D");
  const [card] = await createCards(db, deck.id, [{ front: "Q", back: "A" }]);
  await skipCard(db, card, new Date(2026, 11, 15, 22, 30).getTime());
  const skipped = (await db.cards.get(card.id))!;
  expect(skipped).toEqual({ ...card, due: new Date(2026, 11, 16).getTime(), updatedAt: skipped.updatedAt });
  expect(await db.outbox.get(`cards:${card.id}`)).toBeDefined();
  expect(await db.reviewLogs.count()).toBe(0);
  await undoAnswer(db, card, null);
  expect((await db.cards.get(card.id))!.due).toBe(card.due);
});

describe("decks", () => {
  it("are listed by name, without the deleted ones", async () => {
    const db = fresh();
    const [b, , old] = [await createDeck(db, "B"), await createDeck(db, "a"), await createDeck(db, "Old")];
    await createCards(db, old.id, [{ front: "Q", back: "A" }]);
    await deleteDeck(db, old.id);
    expect((await listDecks(db)).map((d) => d.name)).toEqual(["a", "B"]);
    await deleteDeck(db, b.id);
    expect((await listDecks(db)).map((d) => d.name)).toEqual(["a"]);
  });

  it("never leave a card without a deck, whenever it is saved during the deletion", async () => {
    for (let delay = 0; delay < 12; delay++) {
      const db = fresh();
      const deck = await createDeck(db, "Deck");
      const deleting = deleteDeck(db, deck.id);
      await turns(delay);
      await createCards(db, deck.id, [{ front: "Q", back: "A" }]);
      await deleting;
      const decks = new Set((await listDecks(db)).map((d) => d.id));
      expect((await live(db, "cards")).every((c) => decks.has(c.deckId))).toBe(true);
    }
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
