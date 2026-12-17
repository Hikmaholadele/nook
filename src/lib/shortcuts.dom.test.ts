// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ignoreForPageShortcuts, isTypingTarget } from "./shortcuts";

function el(html: string, selector: string): Element {
  document.body.innerHTML = html;
  const found = document.querySelector(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
}

describe("page shortcut targets", () => {
  it("treats text fields and editable content as typing", () => {
    expect(isTypingTarget(el("<input>", "input"))).toBe(true);
    expect(isTypingTarget(el("<textarea></textarea>", "textarea"))).toBe(true);
    expect(isTypingTarget(el("<select></select>", "select"))).toBe(true);
    expect(isTypingTarget(el('<div contenteditable="true"><b>x</b></div>', "b"))).toBe(true);
    expect(isTypingTarget(el("<button>x</button>", "button"))).toBe(false);
    expect(isTypingTarget(document.body)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it("leaves keys inside a dialog to the dialog", () => {
    expect(ignoreForPageShortcuts(el("<dialog open><button>Close</button></dialog>", "button"))).toBe(true);
    expect(ignoreForPageShortcuts(el("<main><button>Show answer</button></main>", "button"))).toBe(false);
    expect(ignoreForPageShortcuts(window)).toBe(false);
  });
});
