import { describe, expect, it } from "vitest";
import { clozeNumbers, expandCloze, hasCloze } from "./cloze";
import { cardKey, extractCards } from "./extract";

describe("cloze deletions", () => {
  it("makes one card per number, hiding only that deletion", () => {
    expect(expandCloze("The {{c1::mitochondria}} is the {{c2::powerhouse}} of the cell.")).toEqual([
      { front: "The […] is the powerhouse of the cell.", back: "The **mitochondria** is the powerhouse of the cell." },
      { front: "The mitochondria is the […] of the cell.", back: "The mitochondria is the **powerhouse** of the cell." },
    ]);
  });

  it("hides every deletion that shares a number on the same card", () => {
    const [card, ...rest] = expandCloze("{{c1::H}} and {{c1::O}} make water");
    expect(rest).toEqual([]);
    expect(card.front).toBe("[…] and […] make water");
    expect(card.back).toBe("**H** and **O** make water");
  });

  it("shows a hint in place of the ellipsis", () => {
    expect(expandCloze("Kenya's capital is {{c1::Nairobi::city}}.")[0]).toEqual({
      front: "Kenya's capital is [city].",
      back: "Kenya's capital is **Nairobi**.",
    });
  });

  it("orders cards by number, skipping gaps, and handles multi-line text", () => {
    expect(clozeNumbers("{{c3::c}} {{c1::a}} {{c3::again}}")).toEqual([1, 3]);
    const cards = expandCloze("Line {{c2::two}}\nand {{c1::one}}");
    expect(cards.map((c) => c.front)).toEqual(["Line two\nand […]", "Line […]\nand one"]);
  });

  it("ignores text without well-formed deletions", () => {
    for (const text of ["plain", "{{c1::}}", "{c1::x}", "{{x::y}}", "{{c::y}}"]) {
      expect(hasCloze(text)).toBe(false);
      expect(expandCloze(text)).toEqual([]);
    }
  });

  it("is detected repeatedly (no stale regex state)", () => {
    expect(hasCloze("{{c1::a}}")).toBe(true);
    expect(hasCloze("{{c1::a}}")).toBe(true);
  });
});

describe("extractCards with cloze lines", () => {
  const md = [
    "# Biology",
    "- The {{c1::nucleus}} holds {{c2::DNA}}.",
    "Capital of Kenya :: Nairobi",
    "```",
    "{{c1::not a card}}",
    "```",
  ].join("\n");

  it("expands cloze lines alongside other formats and skips code blocks", () => {
    const cards = extractCards(md);
    expect(cards.map((c) => c.front)).toEqual([
      "The […] holds DNA.",
      "The nucleus holds […].",
      "Capital of Kenya",
    ]);
  });

  it("gives sibling cloze cards distinct identities", () => {
    const keys = extractCards(md).map(cardKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
