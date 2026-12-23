import { describe, expect, it } from "vitest";
import { mapOffset, mergeText } from "./text-merge";

const text = (...lines: string[]) => lines.join("\n");

describe("mergeText", () => {
  const base = text("# Trip", "", "- [ ] tickets", "- [ ] hotel", "- [ ] maps", "", "Notes");

  it("takes the only side that changed", () => {
    expect(mergeText(base, base, "new")).toBe("new");
    expect(mergeText(base, "new", base)).toBe("new");
    expect(mergeText(base, "same", "same")).toBe("same");
  });

  it.each([
    [
      "edits far apart",
      text("# Trip to Accra", "", "- [ ] tickets", "- [ ] hotel", "- [ ] maps", "", "Notes"),
      text("# Trip", "", "- [ ] tickets", "- [ ] hotel", "- [ ] maps", "", "Notes: pack light"),
      text("# Trip to Accra", "", "- [ ] tickets", "- [ ] hotel", "- [ ] maps", "", "Notes: pack light"),
    ],
    [
      "neighbouring lines",
      base.replace("[ ] tickets", "[x] tickets"),
      base.replace("[ ] hotel", "[x] hotel"),
      base.replace("[ ] tickets", "[x] tickets").replace("[ ] hotel", "[x] hotel"),
    ],
    [
      "a deletion and an edit elsewhere",
      base.replace("- [ ] hotel\n", ""),
      base.replace("Notes", "Packing"),
      base.replace("- [ ] hotel\n", "").replace("Notes", "Packing"),
    ],
    [
      "a line added next to one that was edited",
      base.replace("- [ ] maps", "- [x] maps"),
      base.replace("- [ ] maps", "- [ ] maps\n- [ ] visa"),
      base.replace("- [ ] maps", "- [x] maps\n- [ ] visa"),
    ],
    [
      "the same edit on both sides plus one more",
      base.replace("Notes", "Packing"),
      base.replace("Notes", "Packing").replace("# Trip", "# Holiday"),
      base.replace("Notes", "Packing").replace("# Trip", "# Holiday"),
    ],
  ])("merges %s, whichever side is first", (_, a, b, merged) => {
    expect(mergeText(base, a, b)).toBe(merged);
    expect(mergeText(base, b, a)).toBe(merged);
  });

  it("keeps lines both sides added at the end, first's first", () => {
    expect(mergeText("log", "log\nfrom phone", "log\nfrom laptop")).toBe("log\nfrom phone\nfrom laptop");
    expect(mergeText("log\n", "log\nfrom phone", "log\nfrom laptop")).toBe("log\nfrom phone\nfrom laptop");
    expect(mergeText("", "one", "two")).toBe("one\ntwo");
  });

  it("reports edits to the same line, and an edit of a deleted line, as unmergeable", () => {
    expect(mergeText(base, base.replace("Notes", "A"), base.replace("Notes", "B"))).toBeNull();
    expect(mergeText(base, base.replace("- [ ] hotel\n", ""), base.replace("hotel", "hostel"))).toBeNull();
  });

  it("copes with a rewritten long note", () => {
    const long = Array.from({ length: 5_000 }, (_, i) => `line ${i}`);
    const rewritten = ["title", ...long.slice(1).map((l) => `new ${l}`)].join("\n");
    expect(mergeText(long.join("\n"), rewritten, long.join("\n") + "\nend")).toBe(rewritten + "\nend");
  });

  it("applies random edits to separate parts of a note exactly", () => {
    // Small deterministic generator, so a failure can be reproduced.
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    // Few distinct lines, so the diff has many ways to line them up.
    const block = (n: number) => Array.from({ length: n }, () => "abc"[random(3)]);
    const edit = (lines: string[]) => {
      const out = [...lines];
      for (let i = 0; i <= random(4); i++) out.splice(random(out.length + 1), random(3), ...block(random(3)));
      return out;
    };
    for (let i = 0; i < 2_000; i++) {
      const top = block(random(9));
      const bottom = block(random(9));
      const [newTop, newBottom] = [edit(top), edit(bottom)];
      const divider = ["== 1 ==", "== 2 =="];
      const join = (a: string[], b: string[]) => [...a, ...divider, ...b].join("\n");
      expect(mergeText(join(top, bottom), join(newTop, bottom), join(top, newBottom))).toBe(join(newTop, newBottom));
    }
  });
});

describe("mapOffset", () => {
  it("keeps the cursor next to the same text", () => {
    const before = "first\nsecond";
    const after = "zero\nfirst\nsecond";
    expect(mapOffset(before, after, before.length)).toBe(after.length);
    expect(mapOffset(before, before + "\nthird", 3)).toBe(3);
    expect(mapOffset("abcXdef", "abcdef", 4)).toBe(3);
    expect(mapOffset("abcXYZdef", "abcdef", 5)).toBe(3);
  });
});
