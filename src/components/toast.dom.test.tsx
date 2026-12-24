// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "./toast";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;
const undo = vi.fn();

function Trigger() {
  const notify = useToast();
  return <button onClick={() => notify("Moved to trash.", { action: { label: "Undo", run: undo } })}>Trash</button>;
}

const button = (name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === name);
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  undo.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<ToastProvider><Trigger /></ToastProvider>));
  act(() => button("Trash")!.click());
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

it("goes away by itself", () => {
  wait(5_900);
  expect(button("Undo")).toBeDefined();
  wait(200);
  expect(button("Undo")).toBeUndefined();
  expect(undo).not.toHaveBeenCalled();
});

it("stays while its button has focus, and leaves some time after that", () => {
  wait(5_000);
  act(() => button("Undo")!.focus());
  wait(60_000);
  expect(button("Undo")).toBeDefined();
  act(() => button("Undo")!.blur());
  wait(5_900);
  expect(button("Undo")).toBeDefined();
  wait(200);
  expect(button("Undo")).toBeUndefined();
});

it("closes when its button is used", () => {
  act(() => button("Undo")!.click());
  expect(undo).toHaveBeenCalledOnce();
  expect(button("Undo")).toBeUndefined();
});
