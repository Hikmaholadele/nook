// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createNote } from "@/lib/actions";
import { NookDB } from "@/lib/local/db";
import { reportInDialog, STORAGE_FAILED } from "@/lib/storage-errors";
import { Modal, returnFocus } from "./ui";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

// jsdom has no modal dialogs; model just the open state and the close event.
beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function Harness({ withField = true, removeOpener = false }: { withField?: boolean; removeOpener?: boolean }) {
  const [open, setOpen] = useState(false);
  const [openerGone, setOpenerGone] = useState(false);
  return (
    <>
      {!openerGone && (
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
      )}
      <button type="button">Elsewhere</button>
      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          if (removeOpener) setOpenerGone(true);
        }}
        title="Rename"
      >
        {withField && <input aria-label="Name" data-autofocus />}
        <button type="button">Save</button>
      </Modal>
    </>
  );
}

const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!;

function openFromButton() {
  const opener = button("Open");
  opener.focus();
  act(() => opener.click());
  return opener;
}

describe("Modal focus management", () => {
  it("moves focus to the field marked data-autofocus when it opens", () => {
    render(<Harness />);
    openFromButton();
    expect(document.querySelector("dialog")!.open).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('input[aria-label="Name"]'));
  });

  it("names the dialog by its title", () => {
    render(<Harness />);
    openFromButton();
    const dialog = document.querySelector("dialog")!;
    const title = document.getElementById(dialog.getAttribute("aria-labelledby")!);
    expect(title?.textContent).toBe("Rename");
  });

  it("returns focus to the opener when closed with the Close button", () => {
    render(<Harness />);
    const opener = openFromButton();
    button("Close").focus();
    act(() => button("Close").click());
    expect(document.querySelector("dialog")!.open).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("returns focus to the opener when the browser closes it (Escape)", () => {
    render(<Harness withField={false} />);
    const opener = openFromButton();
    button("Save").focus();
    act(() => document.querySelector("dialog")!.close());
    expect(document.activeElement).toBe(opener);
  });

  it("leaves focus alone when the opener has left the page", () => {
    render(<Harness removeOpener />);
    openFromButton();
    button("Close").focus();
    act(() => button("Close").click());
    expect(button("Open")).toBeUndefined();
    expect(document.activeElement).not.toBe(button("Elsewhere"));
  });
});

describe("Modal storage failures", () => {
  const alert = () => document.querySelector('dialog [role="alert"]');

  it("shows a change that could not be stored, until one is or it closes", () => {
    render(<Harness />);
    expect(reportInDialog()).toBe(false);
    openFromButton();
    expect(alert()).toBeNull();
    act(() => void expect(reportInDialog()).toBe(true));
    const first = alert();
    expect(first?.textContent).toBe(STORAGE_FAILED);
    act(() => void reportInDialog());
    expect(alert()).not.toBe(first); // a new one, so that it is announced again

    act(() => button("Close").click());
    expect(reportInDialog()).toBe(false);
    openFromButton();
    expect(alert()).toBeNull();
  });

  it("clears it once something is stored", async () => {
    const db = new NookDB(`modal-${Math.random()}`);
    render(<Harness />);
    openFromButton();
    act(() => void reportInDialog());
    expect(alert()).not.toBeNull();
    await act(() => createNote(db));
    expect(alert()).toBeNull();
  });
});

describe("returnFocus", () => {
  it("skips disabled and detached elements", () => {
    document.body.innerHTML = '<button id="a" disabled>a</button><button id="b">b</button>';
    const a = document.getElementById("a") as HTMLButtonElement;
    const b = document.getElementById("b") as HTMLButtonElement;
    b.focus();
    returnFocus(a);
    expect(document.activeElement).toBe(b);
    const detached = document.createElement("button");
    returnFocus(detached);
    expect(document.activeElement).toBe(b);
    returnFocus(null);
    expect(document.activeElement).toBe(b);
  });
});

function render(node: React.ReactNode) {
  act(() => root.render(node));
}
