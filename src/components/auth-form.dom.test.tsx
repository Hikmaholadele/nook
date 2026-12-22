// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, register } from "@/lib/auth-client";
import { AuthForm } from "./auth-form";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/lib/auth-client", async (original) => ({
  ...(await original<typeof import("@/lib/auth-client")>()),
  login: vi.fn(async () => undefined),
  register: vi.fn(async () => undefined),
}));

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const field = () => container.querySelector<HTMLInputElement>("#password")!;
const toggle = (name: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

describe.each(["login", "register"] as const)("password field on the %s form", (mode) => {
  it("starts hidden, and the button shows and hides it without losing the text", () => {
    act(() => root.render(<AuthForm mode={mode} />));
    field().value = "correct horse";
    expect(field().type).toBe("password");

    act(() => toggle("Show password")!.click());
    expect(field().type).toBe("text");
    expect(field().value).toBe("correct horse");
    expect(toggle("Show password")).toBeNull();

    act(() => toggle("Hide password")!.click());
    expect(field().type).toBe("password");
    expect(field().value).toBe("correct horse");
    expect(login).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("submits the password while it is shown", async () => {
    act(() => root.render(<AuthForm mode={mode} />));
    container.querySelector<HTMLInputElement>("#email")!.value = "a@example.com";
    field().value = "correct horse";
    act(() => toggle("Show password")!.click());
    await act(async () => container.querySelector("form")!.requestSubmit());
    if (mode === "login") expect(login).toHaveBeenCalledWith("a@example.com", "correct horse");
    else expect(register).toHaveBeenCalledWith("", "a@example.com", "correct horse");
  });
});
