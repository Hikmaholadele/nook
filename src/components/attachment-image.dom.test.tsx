// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NookDB } from "@/lib/local/db";
import { addAttachments } from "@/lib/attachments/store";
import { attachmentMarkdown } from "@/lib/attachments/refs";
import { Markdown } from "./markdown";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const db = new NookDB(`attachment-image-${Math.random()}`);
vi.mock("./app-provider", () => ({ useDb: () => db }));

let container: HTMLDivElement;
let root: Root;
const revoke = vi.fn();

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = () => "blob:nook/1";
  URL.revokeObjectURL = revoke;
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

async function show(source: string, selector: string) {
  await act(async () => root.render(<Markdown source={source} />));
  await vi.waitFor(async () => {
    await act(async () => {});
    if (!container.querySelector(selector)) throw new Error(`no ${selector} in ${container.innerHTML}`);
  });
  return container.querySelector(selector)!;
}

const add = async () =>
  (
    await addAttachments(db, [
      { name: "cell.png", image: { data: new Uint8Array([1]).buffer, type: "image/png", width: 40, height: 30 } },
    ])
  )[0];

describe("images in Markdown", () => {
  it("shows a stored image from this device and releases it afterwards", async () => {
    const { id } = await add();
    const img = await show(attachmentMarkdown(id, "cell.png"), "img");
    expect(img.getAttribute("src")).toBe("blob:nook/1");
    expect(img.getAttribute("alt")).toBe("cell");
    expect(img.getAttribute("width")).toBe("40");
    act(() => root.render(<Markdown source="" />));
    expect(revoke).toHaveBeenCalledWith("blob:nook/1");
  });

  it("says when an image has not been downloaded, or does not exist", async () => {
    const { id } = await add();
    await db.files.delete(id);
    const waiting = await show(attachmentMarkdown(id, "cell.png"), '[role="img"]');
    expect(waiting.getAttribute("aria-label")).toBe("cell (not downloaded yet)");
    const gone = await show(`![Lost](attachment:${crypto.randomUUID()})`, '[aria-label^="Lost"]');
    expect(gone.getAttribute("aria-label")).toBe("Lost (not available)");
  });

  it("leaves web images alone and blocks other schemes", async () => {
    const web = await show("![w](https://example.com/a.png)", "img");
    expect(web.getAttribute("src")).toBe("https://example.com/a.png");
    await act(async () => root.render(<Markdown source={"![x](attachment:nope) [y](attachment:nope)"} />));
    expect(container.innerHTML).not.toContain("attachment:nope");
  });
});
