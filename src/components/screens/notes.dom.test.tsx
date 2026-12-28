// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createNote, createNotebook, ensureTag, setNoteTags } from "@/lib/actions";
import { NookDB } from "@/lib/local/db";
import type { Note, Notebook } from "@/lib/model";
import { NotesScreen } from "./notes";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let db: NookDB;
const replace = vi.fn();
const router = { replace };
const params = new URLSearchParams();
const toasts: { message: string; undo?: () => void }[] = [];
const notify = (message: string, opts?: { action?: { run: () => void } }) =>
  void toasts.push({ message, undo: opts?.action?.run });
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => params }));
vi.mock("@/components/app-provider", async () => {
  const { useState } = await import("react");
  return {
    useDb: () => db,
    useApp: () => {
      const [settings, setSettings] = useState({ noteSort: "updated" });
      return { db, settings, updateSettings: (s: Partial<typeof settings>) => setSettings((prev) => ({ ...prev, ...s })) };
    },
  };
});
vi.mock("@/components/toast", () => ({ useToast: () => notify }));

let container: HTMLDivElement;
let root: Root;
let notes: Note[];
let work: Notebook;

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

beforeEach(async () => {
  db = new NookDB(`notes-screen-${Math.random()}`);
  toasts.length = 0;
  replace.mockClear();
  work = await createNotebook(db, "Work");
  notes = [];
  for (const title of ["One", "Two", "Three", "Four"]) notes.push(await createNote(db, { title }));
  // Listed newest first; fixed times keep the order Four, Three, Two, One.
  await Promise.all(notes.map((n, i) => db.notes.update(n.id, { updatedAt: 1000 + i })));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<NotesScreen />));
  await until(() => rows().length === 4);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function until(check: () => boolean) {
  // React applies updates when act() ends, so check between short waits.
  await vi.waitFor(async () => {
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(check()).toBe(true);
  });
}

const list = () => container.querySelector('section[aria-label="Notes"]')!;
const rows = () => [...list().querySelectorAll<HTMLButtonElement>("ul.divide-y > li [data-note-id]")];
const row = (title: string) => rows().find((r) => r.textContent!.startsWith(title))!;
const checked = () => rows().filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.getAttribute("aria-label"));
const button = (name: string) =>
  [...list().querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent!.trim()) === name,
  )!;
const click = (el: Element, init: MouseEventInit = {}) =>
  act(() => void el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
const press = (el: Element, key: string, init: KeyboardEventInit = {}) =>
  act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })));

const shownTitles = () => rows().map((r) => r.querySelector("p")!.textContent);
function sortBy(value: string) {
  const select = list().querySelector<HTMLSelectElement>('select[aria-label="Sort notes by"]')!;
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("sorts the list, keeps what is selected, and selects ranges in the order shown", () => {
  expect(shownTitles()).toEqual(["Four", "Three", "Two", "One"]);
  click(row("Four"), { ctrlKey: true });
  sortBy("title");
  expect(shownTitles()).toEqual(["Four", "One", "Three", "Two"]);
  expect(checked()).toEqual(["Four"]);
  click(row("Three"), { shiftKey: true });
  expect(checked()).toEqual(["Four", "One", "Three"]);
});

it("shows when notes were created while sorted by that", async () => {
  await db.notes.update(notes[0].id, { createdAt: Date.now() + 1000 });
  sortBy("created");
  await until(() => shownTitles()[0] === "One");
  expect(row("One").textContent).toContain("Created just now");
});

describe("selecting notes", () => {
  it("opens a note on a plain click and selects with the button, Ctrl and Shift", () => {
    click(row("Two"));
    expect(replace).toHaveBeenCalledWith(expect.stringContaining(notes[1].id), expect.anything());
    replace.mockClear();

    click(row("Four"), { ctrlKey: true });
    expect(checked()).toEqual(["Four"]);
    click(row("Two"), { shiftKey: true });
    expect(checked()).toEqual(["Four", "Three", "Two"]);
    click(row("Three"));
    expect(checked()).toEqual(["Four", "Two"]);
    expect(list().querySelector('[role="status"]')?.textContent).toBe("2 selected");
    expect(replace).not.toHaveBeenCalled();
  });

  it("selects all with Ctrl+A and leaves with Escape, returning focus to the Select button", () => {
    click(button("Select notes"));
    expect(checked()).toEqual([]);
    expect(button("Move to trash").disabled).toBe(true);
    press(rows()[0], "a", { ctrlKey: true });
    expect(checked()).toHaveLength(4);
    press(rows()[0], "Escape");
    expect(rows()[0].hasAttribute("aria-checked")).toBe(false);
    expect(document.activeElement).toBe(button("Select notes"));
  });

  it("moves the selected notes to a notebook and undoes it", async () => {
    click(row("One"), { ctrlKey: true });
    click(row("Two"));
    click(button("Move to notebook"));
    const select = container.querySelector<HTMLSelectElement>("dialog[open] select")!;
    act(() => {
      select.value = work.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    click(container.querySelector('dialog[open] button[type="submit"]')!);
    await until(() => toasts.length === 1 && button("Move to notebook") === undefined);
    expect(toasts[0].message).toBe("Moved 2 notes to Work.");
    expect(await db.notes.filter((n) => n.notebookId === work.id).count()).toBe(2);

    toasts[0].undo!();
    await vi.waitFor(async () => expect(await db.notes.filter((n) => n.notebookId === work.id).count()).toBe(0));
  });

  it("moves the selected notes to the trash", async () => {
    click(row("Four"), { ctrlKey: true });
    click(button("Select all"));
    click(button("Move to trash"));
    await until(() => rows().length === 0);
    expect(toasts[0].message).toBe("Moved 4 notes to trash.");
    // The list is empty now, but focus is still somewhere useful.
    expect(document.activeElement).toBe(button("Select notes"));
  });

  it("shows tags that only some notes have as mixed and leaves them alone unless changed", async () => {
    const [exam, lab] = [await ensureTag(db, "exam"), await ensureTag(db, "lab")];
    await setNoteTags(db, notes[0].id, [exam.id]);
    await until(() => row("One").textContent!.includes("exam"));
    click(row("One"), { ctrlKey: true });
    click(row("Two"));
    click(button("Edit tags"));
    const [examBox, labBox] = container.querySelectorAll<HTMLInputElement>('dialog[open] input[type="checkbox"]');
    expect([examBox.indeterminate, examBox.checked, labBox.indeterminate]).toEqual([true, false, false]);
    act(() => labBox.click());
    click(container.querySelector('dialog[open] button[type="submit"]')!);
    await until(() => toasts.length === 1);
    expect(toasts[0].message).toBe("Updated tags on 2 notes.");
    const links = await db.noteTags.filter((l) => l.deletedAt === null).toArray();
    expect(links.map((l) => `${l.noteId}:${l.tagId}`).sort()).toEqual(
      [`${notes[0].id}:${exam.id}`, `${notes[0].id}:${lab.id}`, `${notes[1].id}:${lab.id}`].sort(),
    );
  });
});
