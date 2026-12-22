// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { attachmentMarkdown } from "@/lib/attachments/refs";
import { addAttachments } from "@/lib/attachments/store";
import { NookDB } from "@/lib/local/db";
import { NoteImages } from "./note-images";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const db = new NookDB(`note-images-${Math.random()}`);
vi.mock("../app-provider", () => ({ useDb: () => db }));

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = () => "blob:nook/1";
  URL.revokeObjectURL = () => {};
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

it("shows a note's images while writing, and drops them with their Markdown", async () => {
  const [a] = await addAttachments(db, [
    { name: "IMG_7373.png", image: { data: new Uint8Array([1]).buffer, type: "image/png", width: 40, height: 30 } },
  ]);
  const onOpen = vi.fn();
  await act(async () => root.render(<NoteImages content={`Hi ${attachmentMarkdown(a.id, a.name)}`} onOpen={onOpen} />));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:nook/1");
  });
  const button = container.querySelector<HTMLButtonElement>("button")!;
  expect(button.getAttribute("aria-label")).toBe("IMG_7373: show in preview");
  act(() => button.click());
  expect(onOpen).toHaveBeenCalledOnce();

  act(() => root.render(<NoteImages content="Hi" onOpen={onOpen} />));
  expect(container.innerHTML).toBe("");
});
