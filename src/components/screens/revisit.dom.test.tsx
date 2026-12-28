// @vitest-environment jsdom
import Dexie from "dexie";
import { Activity, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createCards, createDeck, createNote, saveBookmark } from "@/lib/actions";
import { NookDB } from "@/lib/local/db";
import { SearchIndex } from "@/lib/search/index";
import { DEFAULT_LIMITS } from "@/lib/srs/queue";
import { BookmarksScreen } from "./bookmarks";
import { DeckScreen } from "./deck";
import { ReviewScreen } from "./review";
import { SearchScreen } from "./search";

/**
 * Next.js hides a screen when you leave it and shows the same one, state
 * included, when you come back. These tests visit each screen twice.
 */

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let db: NookDB;
let params = new URLSearchParams();
let container: HTMLDivElement;
let root: Root;
const router = { replace: (href: string) => void (params = new URL(href, "http://nook.test").searchParams), push: vi.fn() };
const settings = { limits: DEFAULT_LIMITS };
const search = { index: new SearchIndex(), version: 0, ready: true };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => params }));
vi.mock("@/components/app-provider", () => ({ useDb: () => db, useApp: () => ({ db, settings }) }));
vi.mock("@/components/search-provider", () => ({ useSearch: () => search }));
vi.mock("@/components/toast", () => ({ useToast: () => () => {} }));

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

beforeEach(() => {
  db = new NookDB(`revisit-${Math.random()}`);
  params = new URLSearchParams();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function show(screen: ReactNode, query = "") {
  params = new URLSearchParams(query);
  act(() => root.render(<Activity mode="visible">{screen}</Activity>));
}

function leave(screen: ReactNode) {
  params = new URLSearchParams();
  act(() => root.render(<Activity mode="hidden">{screen}</Activity>));
}

async function until(check: () => boolean) {
  await vi.waitFor(async () => {
    await act(() => new Promise((r) => setTimeout(r, 10)));
    if (!check()) throw new Error(`Still waiting. On screen: ${container.textContent}`);
  });
}

const button = (name: string) =>
  [...container.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim().startsWith(name))!;
const click = (name: string) => act(() => button(name).click());
const field = () => container.querySelector<HTMLTextAreaElement | HTMLInputElement>("dialog[open] textarea, dialog[open] input");

it("starts each review session afresh", async () => {
  const deck = await createDeck(db, "Animals");
  await createCards(db, deck.id, [{ front: "Q1", back: "A1" }]);
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q1"));
  click("Show answer");
  click("Easy");
  await until(() => container.textContent!.includes("You reviewed 1 card."));

  leave(<ReviewScreen />);
  await createCards(db, deck.id, [{ front: "Q2", back: "A2" }]);
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q2"));
  expect(container.querySelector("[role=progressbar]")!.getAttribute("aria-valuenow")).toBe("0");
  expect(button("Undo").disabled).toBe(true);
});

it("starts afresh when going from one note's cards to another's", async () => {
  const deck = await createDeck(db, "Animals");
  const cats = await createNote(db, { title: "Cats" });
  const dogs = await createNote(db, { title: "Dogs" });
  await createCards(db, deck.id, [
    { front: "Q1", back: "A1", noteId: cats.id },
    { front: "Q2", back: "A2", noteId: dogs.id },
  ]);
  show(<ReviewScreen />, `note=${cats.id}`);
  await until(() => container.textContent!.includes("Q1") && container.querySelector("h1")!.textContent === "Review: Cats");
  click("Show answer");
  click("Easy");
  await until(() => container.textContent!.includes("You reviewed 1 card."));
  expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(Array(2).fill(`/app/notes?id=${cats.id}`));

  show(<ReviewScreen />, `note=${dogs.id}`);
  await until(() => container.textContent!.includes("Q2") && container.querySelector("h1")!.textContent === "Review: Dogs");
  expect(button("Undo").disabled).toBe(true);
});

it("hides an answer that was showing when the review was left", async () => {
  const deck = await createDeck(db, "Animals");
  await createCards(db, deck.id, [{ front: "Q1", back: "A1" }]);
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q1"));
  click("Show answer");
  expect(container.textContent).toContain("A1");

  leave(<ReviewScreen />);
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q1"));
  expect(container.textContent).not.toContain("A1");
});

it("hides the answer when the same card comes straight back", async () => {
  const deck = await createDeck(db, "Animals");
  await createCards(db, deck.id, [{ front: "Q1", back: "A1" }]);
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q1"));
  click("Show answer");
  click("Again");
  // Undo is offered once the answer has been saved.
  await until(() => container.textContent!.includes("0 new, 1 learning") && !button("Undo").disabled);
  expect(container.textContent).toContain("Q1");
  expect(container.textContent).not.toContain("A1");
});

const question = () => container.querySelector("[aria-label=Question]")?.textContent;
const press = (key: string, repeat = false) =>
  act(() => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true })));

it("sets one card aside while a key is held down", async () => {
  const deck = await createDeck(db, "Animals");
  await createCards(db, deck.id, ["Q1", "Q2", "Q3"].map((front) => ({ front, back: "A" })));
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q1"));
  press("x");
  await until(() => container.textContent!.includes("Suspended: Q1"));
  press("x", true);
  press("s", true);
  await until(() => !button("Suspend card").disabled);
  expect(await db.cards.filter((c) => c.suspended).count()).toBe(1);
  expect(container.textContent).toContain("Suspended: Q1");
  expect(button("Undo").disabled).toBe(false);
});

it("does not rate the card while the key that showed its answer is held down", async () => {
  const deck = await createDeck(db, "Animals");
  await createCards(db, deck.id, [{ front: "Q1", back: "A1" }]);
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q1"));
  press(" ");
  await until(() => container.textContent!.includes("A1"));
  press(" ", true);
  await until(() => !button("Good").disabled);
  expect(await db.reviewLogs.count()).toBe(0);
  press(" ");
  await until(() => !container.textContent!.includes("A1"));
  expect(await db.reviewLogs.count()).toBe(1);
});

it("hides the answer of a card brought back after it was skipped", async () => {
  const deck = await createDeck(db, "Animals");
  await createCards(db, deck.id, [{ front: "Q1", back: "A1" }]);
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q1"));
  click("Show answer");
  click("Skip until tomorrow");
  await until(() => container.textContent!.includes("Session complete"));
  click("Undo");
  await until(() => button("Show answer") !== undefined);
  expect(container.textContent).not.toContain("A1");
});

it("acts once on a card that is still on screen after it was saved", async () => {
  const deck = await createDeck(db, "Animals");
  await createCards(db, deck.id, ["Q1", "Q2"].map((front) => ({ front, back: "A" })));
  show(<ReviewScreen />);
  await until(() => question() === "Q1");

  // Hold back the list the screen reads, as a large library does.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const read = db.decks.filter.bind(db.decks);
  const slow = vi.spyOn(db.decks, "filter").mockImplementation((fn) => {
    const list = read(fn);
    const toArray = list.toArray.bind(list);
    list.toArray = (() => Dexie.Promise.resolve(held).then(() => toArray())) as typeof list.toArray;
    return list;
  });
  press("s");
  await until(() => container.textContent!.includes("Skipped until tomorrow: Q1") && !button("Suspend card").disabled);
  expect(question()).toBe("Q1");
  press("x");
  await until(() => !button("Suspend card").disabled);
  slow.mockRestore();
  release();
  await until(() => question() === "Q2");
  expect(await db.cards.filter((c) => c.suspended).count()).toBe(0);

  press("z");
  await until(() => question() === "Q1");
  expect(button("Undo").disabled).toBe(true);
});

it("undoes one step at a time, however quickly it is asked", async () => {
  const deck = await createDeck(db, "Animals");
  await createCards(db, deck.id, ["Q1", "Q2"].map((front) => ({ front, back: "A" })));
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q1"));
  for (const front of ["Q1", "Q2"]) {
    press("x");
    await until(() => container.textContent!.includes(`Suspended: ${front}`) && question() !== front);
  }
  press("z");
  press("z"); // while the first is still being saved
  await until(() => container.querySelector("[aria-label=Question]")?.textContent === "Q2" && !button("Suspend card").disabled);
  expect(button("Undo").disabled).toBe(false);
  press("z");
  await until(() => container.querySelector("[aria-label=Question]")?.textContent === "Q1");
  expect(await db.cards.filter((c) => c.suspended).count()).toBe(0);
});

it("says when an answer, a suspension or an undo cannot be saved, and lets it be tried again", async () => {
  const deck = await createDeck(db, "Animals");
  await createCards(db, deck.id, ["Q1", "Q2"].map((front) => ({ front, back: "A" })));
  vi.spyOn(console, "error").mockImplementation(() => {});
  let full = true;
  const refuse = () => {
    if (full) throw new DOMException("No space left", "QuotaExceededError");
  };
  db.cards.hook("updating", refuse);
  const failed = () => container.textContent!.includes("Could not be saved") && !button("Suspend card").disabled;
  const retry = async (key: string, saved: () => boolean) => {
    full = true;
    press(key);
    await until(failed);
    full = false;
    press(key);
    await until(() => !container.textContent!.includes("Could not be saved") && saved());
  };
  show(<ReviewScreen />);
  await until(() => container.textContent!.includes("Q1"));

  press(" ");
  await retry("3", () => container.querySelector("[aria-label=Question]")?.textContent === "Q2");
  expect(await db.reviewLogs.count()).toBe(1);
  await until(() => !button("Suspend card").disabled);
  await retry("x", () => container.textContent!.includes("Suspended: Q2"));
  await until(() => !button("Suspend card")?.disabled);
  await retry("z", () => container.querySelector("[aria-label=Question]")?.textContent === "Q2");
  vi.restoreAllMocks();
});

it("opens every card linked to, not only the first", async () => {
  const deck = await createDeck(db, "Animals");
  const [zebra, walrus] = await createCards(db, deck.id, [
    { front: "zebra", back: "striped" },
    { front: "walrus", back: "tusked" },
  ]);
  for (const card of [zebra, walrus, walrus]) {
    show(<DeckScreen />, `card=${card.id}`);
    await until(() => field()?.value === card.front);
    click("Close");
    expect(params.get("id")).toBe(deck.id);
    show(<DeckScreen />, params.toString());
    expect(field()).toBeNull();
  }
});

it("opens the same saved link, and the new link form, more than once", async () => {
  const saved = await saveBookmark(db, { url: "https://example.com/", title: "Example", description: "", tags: [], notebookId: null });
  for (const [query, url] of [[`id=${saved.id}`, saved.url], [`id=${saved.id}`, saved.url], ["new=1", ""], ["new=1", ""]]) {
    show(<BookmarksScreen />, query);
    await until(() => field()?.value === url);
    click("Close");
    show(<BookmarksScreen />);
    expect(field()).toBeNull();
  }
});

it("follows a link to another search, and keeps what is being typed", async () => {
  const box = () => container.querySelector<HTMLInputElement>("input[type=search]")!;
  show(<SearchScreen />, "q=zebra");
  expect(box().value).toBe("zebra");
  show(<SearchScreen />, "q=walrus");
  expect(box().value).toBe("walrus");

  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), value);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  type("otter");
  await until(() => params.get("q") === "otter");
  type("otters"); // typed on before the address caught up
  show(<SearchScreen />, "q=otter");
  expect(box().value).toBe("otters");
});

it("opens the form for every link shared, also the same one twice", async () => {
  for (const url of ["https://example.com/a", "https://example.com/b", "https://example.com/b"]) {
    show(<BookmarksScreen />, new URLSearchParams({ text: url }).toString());
    await until(() => field()?.value === url);
    click("Close");
    expect(params.size).toBe(0);
    show(<BookmarksScreen />);
    expect(field()).toBeNull();
  }
  // A second link arriving while the form for the first is still open.
  show(<BookmarksScreen />, "url=https://example.com/c");
  await until(() => field()?.value === "https://example.com/c");
  show(<BookmarksScreen />, "url=https://example.com/d");
  await until(() => field()?.value === "https://example.com/d");
});
