// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NookDB } from "@/lib/local/db";
import type { Notebook } from "@/lib/model";
import { NotesSidebar } from "./notes-sidebar";
import type { NotesData } from "./use-notes-data";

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

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <NotesSidebar data={data} filter={{ view: "all", notebookId: null, tagId: null }} counts={{}} onFilter={() => {}} />,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const byLabel = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

describe("NotesSidebar", () => {
  it("names each expand button after its notebook and reports whether it is open", () => {
    const toggle = byLabel("Expand Science");
    expect(toggle).not.toBeNull();
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");

    act(() => toggle!.click());
    const collapse = byLabel("Collapse Science");
    expect(collapse?.getAttribute("aria-expanded")).toBe("true");
    // Biology is now visible; it has no sub-notebooks, so its toggle is hidden and has no state.
    const leaf = byLabel("Expand Biology");
    expect(leaf?.hasAttribute("aria-expanded")).toBe(false);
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
