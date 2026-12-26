import { describe, expect, it } from "vitest";
import { returnPath, signInHref } from "./links";

const searchOf = (href: string) => new URL(href, "http://nook.test").search;

describe("coming back after signing in", () => {
  it("returns to the page that asked for it, with its parameters", () => {
    const page = "/app/bookmarks?title=A+%26+B&text=https%3A%2F%2Fexample.com%2F%3Fa%3D1%26b%3D2";
    expect(returnPath(searchOf(signInHref(page)))).toBe(page);
  });

  it("keeps the plain sign-in address for the start page", () => {
    expect(signInHref("/app")).toBe("/login");
    expect(returnPath("")).toBe("/app");
  });

  it.each([
    "https://evil.example/app",
    "//evil.example/app",
    "/\\evil.example/app",
    "\t//evil.example/app",
    "javascript:alert(1)",
    "/app/../login",
    "/apple",
    "http://",
  ])("does not go to %j", (next) => {
    expect(returnPath(`?next=${encodeURIComponent(next)}`)).toBe("/app");
  });
});
