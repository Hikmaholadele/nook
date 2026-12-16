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

/**
 * Rehype plugin: tags each task checkbox with the source line of its list
 * item (`data-line`), so a click can be mapped back to the Markdown.
 */
export function rehypeTaskLines() {
  return (tree: HastNode) => {
    const walk = (node: HastNode) => {
      if (node.type === "element" && node.tagName === "li" && node.position) {
        const box = findCheckbox(node);
        if (box) box.properties = { ...box.properties, dataLine: node.position.start.line };
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}
