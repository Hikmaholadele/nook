// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NookDB } from "@/lib/local/db";
import type { Notebook } from "@/lib/model";
import { NotesSidebar } from "./notes-sidebar";
import type { NotesData } from "./use-notes-data";
import { changeOpenNotebooks } from "./use-open-notebooks";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const db = new NookDB(`sidebar-${Math.random()}`);
vi.mock("../app-provider", () => ({ useDb: () => db }));
vi.mock("../toast", () => ({ useToast: () => () => {} }));

const notebook = (id: string, name: string, parentId: string | null, sortOrder: number): Notebook => ({
  id,
  name,
  parentId,
  sortOrder,
  icon: null,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
});

const notebooks = [notebook("a", "Science", null, 1), notebook("b", "Biology", "a", 1), notebook("c", "Travel", null, 2)];

const data: NotesData = {
  notes: [],
  notebooks,
  tags: [],
  tagsByNote: new Map(),
  notebookById: new Map(notebooks.map((n) => [n.id, n])),
  tagById: new Map(),
  loaded: true,
};

let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await db.notebooks.bulkPut(notebooks);
});

function mount() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <NotesSidebar data={data} filter={{ view: "all", notebookId: null, tagId: null }} counts={{}} onFilter={() => {}} />,
    ),
  );
}

function unmount() {
  act(() => root.unmount());
  container.remove();
}

async function until(check: () => boolean) {
  await vi.waitFor(async () => {
    await act(() => new Promise((r) => setTimeout(r, 10)));
    if (!check()) throw new Error(`Still waiting. On screen: ${container.textContent}`);
  });
}

beforeEach(async () => {
  await db.meta.clear();
  mount();
  await until(() => byLabel("Expand Science") !== null);
});

afterEach(unmount);

const byLabel = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

describe("NotesSidebar", () => {
  it("names each expand button after its notebook and reports whether it is open", async () => {
    const toggle = byLabel("Expand Science");
    expect(toggle).not.toBeNull();
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");

    act(() => toggle!.click());
    await until(() => byLabel("Collapse Science") !== null);
    const collapse = byLabel("Collapse Science");
    expect(collapse?.getAttribute("aria-expanded")).toBe("true");
    // Biology is now visible; it has no sub-notebooks, so its toggle is hidden and has no state.
    const leaf = byLabel("Expand Biology");
    expect(leaf?.hasAttribute("aria-expanded")).toBe(false);
  });

  it("remembers which notebooks are open, and which were closed again", async () => {
    act(() => byLabel("Expand Science")!.click());
    await until(() => byLabel("Expand Biology") !== null);
    unmount();
    mount();
    await until(() => byLabel("Collapse Science") !== null);
    expect(byLabel("Expand Biology")).not.toBeNull();

    act(() => byLabel("Collapse Science")!.click());
    await until(() => byLabel("Expand Science") !== null);
    unmount();
    mount();
    await until(() => byLabel("Expand Science") !== null);
    expect(byLabel("Expand Biology")).toBeNull();
  });

  it("keeps every change made in quick succession, and forgets deleted notebooks", async () => {
    await db.notebooks.put({ ...notebook("d", "Old", null, 3), deletedAt: 1 });
    await db.meta.put({ key: "openNotebooks", value: ["d", "gone"] });
    await Promise.all(["a", "c"].map((id) => changeOpenNotebooks(db, (open) => open.add(id))));
    expect((await db.meta.get("openNotebooks"))?.value).toEqual(["a", "c"]);
  });

  it("announces a refused keyboard move again when it is repeated", async () => {
    const status = container.querySelector('[role="status"]')!;
    const science = container.querySelector<HTMLButtonElement>('[data-notebook-id="a"]')!;
    const pressAltUp = async () => {
      await act(async () => {
        science.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
        await new Promise((r) => setTimeout(r, 50));
      });
      return status.textContent ?? "";
    };

    const first = await pressAltUp();
    const second = await pressAltUp();
    expect(first).toContain("Science is already first");
    expect(second).toContain("Science is already first");
    expect(second).not.toBe(first);
  });
});
