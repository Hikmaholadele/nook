/** Helpers for GitHub-flavoured task list items (`- [ ] todo`, `1. [x] done`). */

// A list item marker, optionally inside block quotes, followed by a checkbox.
const TASK_LINE = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ xX])(\])/;

/**
 * Sets the checkbox of the task item on `line` (1-based) of `source`.
 * Returns the updated Markdown, or null when that line is not a task item.
 * Only the checkbox character changes; everything else is preserved byte for
 * byte, including Windows line endings.
 */
export function setTaskChecked(source: string, line: number, checked: boolean): string | null {
  if (!Number.isInteger(line) || line < 1) return null;
  let start = 0;
  for (let i = 1; i < line; i++) {
    const nl = source.indexOf("\n", start);
    if (nl === -1) return null;
    start = nl + 1;
  }
  const nl = source.indexOf("\n", start);
  const text = source.slice(start, nl === -1 ? source.length : nl);
  const match = TASK_LINE.exec(text);
  if (!match) return null;
  const at = start + match[1].length;
  return source.slice(0, at) + (checked ? "x" : " ") + source.slice(at + 1);
}

/** Minimal HTML syntax tree shape (hast) used by the rehype plugin below. */
interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  position?: { start: { line: number } };
}

function findCheckbox(li: HastNode): HastNode | undefined {
  for (const child of li.children ?? []) {
    if (child.type !== "element") continue;
    if (child.tagName === "input" && child.properties?.type === "checkbox") return child;
    // Loose lists wrap the item content (and its checkbox) in a paragraph.
    if (child.tagName === "p") return findCheckbox(child);
    return undefined;
  }
  return undefined;
}

/** Longest accessible name given to a task checkbox, in characters. */
export const MAX_TASK_LABEL = 200;

/** Plain text of a task item, leaving out nested lists (they are tasks of their own). */
function taskText(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  if (node.type !== "element" && node.type !== "root") return "";
  if (node.tagName === "ul" || node.tagName === "ol") return "";
  return (node.children ?? []).map(taskText).join("");
}

/** The accessible name for a task item's checkbox: its text, tidied and shortened. */
export function taskLabel(li: HastNode): string {
  const text = taskText(li).replace(/\s+/g, " ").trim();
  if (!text) return "Task";
  return text.length > MAX_TASK_LABEL ? `${text.slice(0, MAX_TASK_LABEL - 1).trimEnd()}…` : text;
}

/**
 * Rehype plugin: tags each task checkbox with the source line of its list
 * item (`data-line`), so a click can be mapped back to the Markdown, and names
 * the checkbox after the item's text so screen readers announce which task it
 * belongs to.
 */
export function rehypeTaskLines() {
  return (tree: HastNode) => {
    const walk = (node: HastNode) => {
      if (node.type === "element" && node.tagName === "li" && node.position) {
        const box = findCheckbox(node);
        if (box) {
          box.properties = { ...box.properties, dataLine: node.position.start.line, ariaLabel: taskLabel(node) };
        }
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}
