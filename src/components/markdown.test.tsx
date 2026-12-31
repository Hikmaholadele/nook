import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MAX_TASK_LABEL, setTaskChecked } from "@/lib/markdown/tasks";
import { wikiLinks } from "@/lib/text";
import { Markdown, linkWikiRefs } from "./markdown";

const noop = () => {};

function checkboxes(html: string): string[] {
  return html.match(/<input[^>]*>/g) ?? [];
}

/** Source lines reported by each clickable checkbox, in document order. */
function taskLines(source: string): number[] {
  const html = renderToStaticMarkup(<Markdown source={source} onToggleTask={noop} />);
  return checkboxes(html).map((box) => Number(/data-line="(\d+)"/.exec(box)?.[1]));
}

describe("Markdown task lists", () => {
  it("renders read-only checkboxes when toggling is not enabled", () => {
    const boxes = checkboxes(renderToStaticMarkup(<Markdown source={"- [ ] a\n- [x] b"} />));
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect(box).toContain("disabled");
  });

  it("renders clickable checkboxes that map back to their source lines", () => {
    const source = "Intro with [[A note]]\n\n- [ ] first\n- [x] second\n  - [ ] nested\n\n> 1. [ ] quoted\n\n- [ ] loose\n\n- [ ] list\n";
    const boxes = checkboxes(renderToStaticMarkup(<Markdown source={source} onToggleTask={noop} />));
    expect(boxes).toHaveLength(6);
    for (const box of boxes) expect(box).not.toContain("disabled");
    expect(boxes[1]).toContain("checked");
    expect(boxes[0]).not.toContain("checked");

    const lines = taskLines(source);
    expect(lines).toEqual([3, 4, 5, 7, 9, 11]);
    for (const line of lines) expect(setTaskChecked(source, line, true)).not.toBeNull();
  });

  it("keeps wiki links on one line so line numbers stay aligned", () => {
    const source = "[[Broken\nlink]] and [[Real|label]]\n- [ ] task";
    expect(linkWikiRefs(source).split("\n")).toHaveLength(3);
    expect(taskLines(source)).toEqual([3]);
  });

  it("ignores checkbox-like text inside code blocks", () => {
    expect(taskLines("```\n- [ ] not a task\n```\n- [ ] real")).toEqual([4]);
  });

  it("names each checkbox after its task text, leaving out nested items", () => {
    const source = "- [ ] Buy **oat** milk and [[Recipes|recipes]]\n  - [x] check `fridge`\n\n- [ ] loose item\n";
    for (const onToggleTask of [undefined, noop]) {
      const boxes = checkboxes(renderToStaticMarkup(<Markdown source={source} onToggleTask={onToggleTask} />));
      const labels = boxes.map((box) => /aria-label="([^"]*)"/.exec(box)?.[1]);
      expect(labels).toEqual(["Buy oat milk and recipes", "check fridge", "loose item"]);
    }
  });

  it("shortens very long task names and falls back for empty items", () => {
    const long = "word ".repeat(100).trim();
    const boxes = checkboxes(renderToStaticMarkup(<Markdown source={`- [ ] ${long}\n- [ ] \u00a0`} onToggleTask={noop} />));
    const labels = boxes.map((box) => /aria-label="([^"]*)"/.exec(box)?.[1] ?? "");
    expect(labels[0].length).toBeLessThanOrEqual(MAX_TASK_LABEL);
    expect(labels[0].endsWith("…")).toBe(true);
    expect(labels[1]).toBe("Task");
  });
});

describe("Wiki links", () => {
  const render = (source: string) =>
    renderToStaticMarkup(<Markdown source={source} className="" resolveWiki={(title) => `/note/${title}`} />);
  /** The targets and texts of the links to notes. */
  const links = (source: string) =>
    [...render(source).matchAll(/<a [^>]*href="\/note\/([^"]*)"[^>]*>(.*?)<\/a>/g)].map((m) => [m[1], m[2]]);

  it.each([
    ["```sh\nif [[ -f a.txt ]]; then\n```", "if [[ -f a.txt ]]; then"],
    ["~~~\n[[a|b]]\n~~~", "[[a|b]]"],
    ["- Step\n\n  ```\n  [[a]]\n  ```", "[[a]]"],
    ["Write `[[Note]]`", "<code>[[Note]]</code>"],
    ["Between `[[` and `]]`", "<code>[[</code> and <code>]]</code>"],
    [String.raw`Not a link: \[[Note]]`, "Not a link: [[Note]]"],
  ])("leaves code as it was written: %j", (source, shown) => {
    expect(render(source)).toContain(shown);
    expect(links(source)).toEqual([]);
    expect(wikiLinks(source)).toEqual([]);
  });

  it.each([
    ["See [[Plants]] and [[Cells|the cell]]", [["Plants", "Plants"], ["Cells", "the cell"]]],
    ["`[[no]]` but [[yes]], and a stray ` before [[this]]", [["yes", "yes"], ["this", "this"]]],
    ["```\n[[no]]\n```\n[[yes]]", [["yes", "yes"]]],
    ["[[Steps: a) and b)]]", [["Steps: a) and b)", "Steps: a) and b)"]]],
    ["| Note |\n| --- |\n| [[Plants\\|leaf]] |", [["Plants", "leaf"]]],
  ])("links the rest: %j", (source, expected) => {
    expect(links(source)).toEqual(expected);
    expect(wikiLinks(source)).toEqual(expected.map(([target]) => target));
  });

  it("shows a note with half an emoji in a link", () => {
    expect(render("[[a\ud83d]]")).toContain("a");
  });
});
