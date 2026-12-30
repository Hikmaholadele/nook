// @vitest-environment jsdom
import { useLiveQuery } from "dexie-react-hooks";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createNote } from "@/lib/actions";
import { NookDB } from "@/lib/local/db";
import { update } from "@/lib/local/repo";
import { NoteEditor } from "./note-editor";
import type { NotesData } from "./use-notes-data";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const db = new NookDB(`note-editor-${Math.random()}`);
const notify = vi.fn();
vi.mock("../app-provider", () => ({ useDb: () => db }));
vi.mock("../toast", () => ({ useToast: () => notify }));

const data = { notes: [], notebooks: [], tags: [], tagsByNote: new Map(), tagById: new Map() } as unknown as NotesData;

function Harness({ id }: { id: string }) {
  const note = useLiveQuery(() => db.notes.get(id), [id]);
  return note ? <NoteEditor note={note} data={data} onBack={() => {}} onOpenNote={() => {}} /> : null;
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ??= () => {};
  HTMLDialogElement.prototype.close ??= () => {};
});
beforeEach(() => {
  notify.mockClear();
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const area = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note content"]')!;
const settle = (check: () => void | Promise<void>) =>
  vi.waitFor(
    async () => {
      await act(async () => {});
      await check();
    },
    { timeout: 3_000 },
  );

function type(value: string) {
  const el = area();
  el.focus();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
  el.setSelectionRange(value.length, value.length);
  act(() => void el.dispatchEvent(new Event("input", { bubbles: true })));
}

async function open(content: string) {
  const note = await createNote(db, { title: "Shared", content });
  await act(async () => root.render(<Harness id={note.id} />));
  await settle(() => expect(area()?.value).toBe(content));
  return note.id;
}

it("merges a change that arrives while typing instead of overwriting it", async () => {
  const id = await open("one\ntwo\nthree");
  type("one\ntwo\nthree!");
  await act(async () => void (await update(db, "notes", id, { content: "ONE\nextra\ntwo\nthree" })));
  await settle(async () => {
    expect((await db.notes.get(id))?.content).toBe("ONE\nextra\ntwo\nthree!");
    expect(area().value).toBe("ONE\nextra\ntwo\nthree!");
  });
  // Still at the end of the line being typed.
  expect(area().selectionStart).toBe(area().value.length);
});

it("keeps the cursor in place when a change arrives between edits", async () => {
  const id = await open("one\ntwo\nthree");
  area().focus();
  area().setSelectionRange(2, 2);
  await act(async () => void (await update(db, "notes", id, { content: "one\ntwo\nthree\nfour" })));
  await settle(() => expect(area().value).toBe("one\ntwo\nthree\nfour"));
  expect(area().selectionStart).toBe(2);
});

it("saves words typed while an autosave was running, when the note is closed right after", async () => {
  const id = await open("draft");
  type("draft one");
  // Hold the database so the autosave has to wait while typing goes on.
  let release = false;
  const held = db.transaction("rw", db.notes, async () => {
    while (!release) await db.notes.get(id);
  });
  await act(async () => void (await new Promise((r) => setTimeout(r, 450))));
  type("draft one two");
  release = true;
  await act(async () => void (await held));
  await settle(async () => expect((await db.notes.get(id))?.content).toBe("draft one"));
  act(() => root.render(null));
  await settle(async () => expect((await db.notes.get(id))?.content).toBe("draft one two"));
});

it("saves at once when the page is hidden or about to close", async () => {
  const id = await open("draft");
  type("draft, hidden");
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  // The page may stop at any moment, so writing has to have begun by now, not after the usual delay.
  expect(localStorage).toHaveLength(1);
  await vi.waitFor(async () => expect((await db.notes.get(id))?.content).toBe("draft, hidden"), { timeout: 300, interval: 10 });
  visibility.mockRestore();

  type("draft, closing");
  act(() => void window.dispatchEvent(new Event("pagehide")));
  await vi.waitFor(async () => expect((await db.notes.get(id))?.content).toBe("draft, closing"), { timeout: 300, interval: 10 });
  await settle(() => expect(localStorage).toHaveLength(0)); // no longer needed
});

it("says once that typing could not be saved, keeps the text and tries again", async () => {
  const id = await open("draft");
  const full = vi.spyOn(db.notes, "get").mockRejectedValue(new Error("QuotaExceededError"));
  type("draft one");
  // Asked twice while the same save is under way: that must not count as saved.
  act(() => void window.dispatchEvent(new Event("pagehide")));
  act(() => void window.dispatchEvent(new Event("pagehide")));
  await settle(() => expect(notify).toHaveBeenCalledWith("The note could not be saved on this device.", { tone: "error" }));
  type("draft one two");
  await act(async () => void (await new Promise((r) => setTimeout(r, 500))));
  expect(notify).toHaveBeenCalledTimes(1);
  expect(area().value).toBe("draft one two");
  expect(localStorage).toHaveLength(1); // for the next visit, if this one ends here

  full.mockRestore();
  type("draft one two three");
  await settle(async () => expect((await db.notes.get(id))?.content).toBe("draft one two three"));
  await settle(() => expect(localStorage).toHaveLength(0));
});

it("shows text that could not be saved when its note is opened again, and saves it", async () => {
  const id = await open("one\ntwo\nthree");
  const full = vi.spyOn(db.notes, "get").mockRejectedValue(new Error("QuotaExceededError"));
  type("one\ntwo\nthree!");
  act(() => root.render(null));
  await settle(() => expect(notify).toHaveBeenCalledWith("The note could not be saved on this device.", { tone: "error" }));
  full.mockRestore();
  await update(db, "notes", id, { content: "ONE\ntwo\nthree" }); // from another device, in the meantime

  await act(async () => root.render(<Harness id={id} />));
  await settle(async () => {
    expect(area()?.value).toBe("ONE\ntwo\nthree!");
    expect((await db.notes.get(id))?.content).toBe("ONE\ntwo\nthree!");
  });
  expect(localStorage).toHaveLength(0);
});

it("keeps text that still cannot be saved when its note is opened again", async () => {
  const id = await open("draft");
  const stored = (await db.notes.get(id))!;
  const full = vi.spyOn(db, "transaction").mockRejectedValue(new Error("QuotaExceededError"));
  const show = () => act(async () => root.render(<NoteEditor note={stored} data={data} onBack={() => {}} onOpenNote={() => {}} />));
  type("draft one");
  act(() => root.render(null));
  for (let visit = 1; visit <= 2; visit++) {
    await settle(() => expect(notify).toHaveBeenCalled());
    notify.mockClear();
    await show();
    expect(area().value).toBe("draft one");
    await settle(() => expect(notify).toHaveBeenCalledTimes(1));
    notify.mockClear();
    act(() => root.render(null));
  }
  await settle(() => expect(notify).toHaveBeenCalled());
  expect(localStorage).toHaveLength(1);
  full.mockRestore();
});

it("restores an earlier version, saving what was still being typed first", async () => {
  const long = "word ".repeat(60);
  const id = await open(long);
  type("short");
  await settle(async () => expect(await db.noteVersions.where("noteId").equals(id).count()).toBe(1));
  type("short, unsaved");
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find((b) => (b.ariaLabel ?? b.textContent) === name)!;
  act(() => button("Version history").click());
  await settle(() => expect(button("Restore this version")).toBeTruthy());
  await act(async () => button("Restore this version").click());
  await settle(async () => {
    expect((await db.notes.get(id))?.content).toBe(long);
    expect(area().value).toBe(long);
  });
  const kept = (await db.noteVersions.where("noteId").equals(id).toArray()).map((v) => v.content);
  expect(kept.sort()).toEqual(["short, unsaved", long]);
});
