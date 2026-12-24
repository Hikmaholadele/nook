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
vi.mock("../app-provider", () => ({ useDb: () => db }));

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
