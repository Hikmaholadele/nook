import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { setTaskChecked } from "@/lib/markdown/tasks";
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
});
