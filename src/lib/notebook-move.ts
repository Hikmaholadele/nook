/**
 * Planning for moving notebooks in the sidebar tree, by drag and drop or by
 * keyboard. Pure functions over the notebook list: they return the records
 * to change, and `moveNotebook` in actions.ts writes them.
 *
 * Siblings are ordered by `sortOrder`, then name (the same order the sidebar
 * shows). A move normally changes one record: the moved notebook gets a
 * `sortOrder` halfway between its new neighbours. When the neighbours have
 * equal orders (for example after an import) the new siblings are renumbered
 * 1, 2, 3, ... and only the ones whose value changes are returned.
 */
import type { Notebook } from "./model";

/** Where to drop relative to the target notebook. */
export type DropPosition = "before" | "after" | "inside";

/** Keyboard moves: among siblings, into the previous sibling, out to the parent's level. */
export type KeyMove = "up" | "down" | "in" | "out";

export interface NotebookChange {
  id: string;
  parentId: string | null;
  sortOrder: number;
}

type Shape = Pick<Notebook, "id" | "parentId" | "sortOrder" | "name">;

const bySidebarOrder = (a: Shape, b: Shape) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

/** Children of `parentId` in sidebar order. */
export function siblingsOf<T extends Shape>(notebooks: T[], parentId: string | null): T[] {
  return notebooks.filter((n) => n.parentId === parentId).sort(bySidebarOrder);
}

/**
 * The notebooks as a tree in which every one can be reached from the top.
 * Devices that change the tree at the same time can leave a notebook inside
 * one that has been deleted, or two inside each other. Such a notebook counts
 * as top level; of a ring, the one with the lowest id, so every device agrees.
 */
export function asTree<T extends Shape>(notebooks: T[]): T[] {
  const byId = new Map(notebooks.map((n) => [n.id, n]));
  const detached = (n: T): boolean => {
    const seen = new Set([n.id]);
    let lowest = true;
    for (let id = n.parentId; id !== null; ) {
      if (id === n.id) return lowest;
      const above = byId.get(id);
      if (!above) return id === n.parentId;
      if (seen.has(id)) return false; // below a ring, not part of it
      seen.add(id);
      lowest &&= n.id < id;
      id = above.parentId;
    }
    return false;
  };
  return notebooks.map((n) => (detached(n) ? { ...n, parentId: null } : n));
}

/** Whether `ancestorId` is `id` or contains it, following parents. */
function isWithin(id: string, ancestorId: string, byId: Map<string, Shape>): boolean {
  const seen = new Set<string>();
  let current: Shape | undefined = byId.get(id);
  while (current && !seen.has(current.id)) {
    if (current.id === ancestorId) return true;
    seen.add(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

/**
 * Plans moving notebook `id` relative to `targetId`. A `null` target means
 * the end of the top level. Returns the changes to save: empty when the
 * notebook is already there, or `null` when the move is not allowed (into
 * itself or one of its own sub-notebooks, or an unknown notebook).
 */
export function planNotebookMove(
  notebooks: Shape[],
  id: string,
  targetId: string | null,
  position: DropPosition,
): NotebookChange[] | null {
  const byId = new Map(notebooks.map((n) => [n.id, n]));
  const moving = byId.get(id);
  if (!moving) return null;

  let parentId: string | null;
  let index: number;
  if (targetId === null) {
    parentId = null;
    index = Infinity;
  } else {
    const target = byId.get(targetId);
    if (!target) return null;
    parentId = position === "inside" ? target.id : target.parentId;
    if (parentId !== null && isWithin(parentId, id, byId)) return null;
    if (target.id === id) return [];
    const others = siblingsOf(notebooks, parentId).filter((n) => n.id !== id);
    index = position === "inside" ? Infinity : others.findIndex((n) => n.id === target.id) + (position === "after" ? 1 : 0);
  }

  const before = siblingsOf(notebooks, parentId);
  const others = before.filter((n) => n.id !== id);
  index = Math.min(index, others.length);
  const after = [...others.slice(0, index), moving, ...others.slice(index)];

  if (moving.parentId === parentId && after.every((n, i) => n.id === before[i]?.id)) return [];

  const prev = after[index - 1];
  const next = after[index + 1];
  let sortOrder: number;
  if (prev && next) sortOrder = (prev.sortOrder + next.sortOrder) / 2;
  else if (prev) sortOrder = prev.sortOrder + 1;
  else if (next) sortOrder = next.sortOrder - 1;
  else sortOrder = 1;

  const fits = (!prev || prev.sortOrder < sortOrder) && (!next || sortOrder < next.sortOrder);
  if (fits) return [{ id, parentId, sortOrder }];

  // Neighbours share an order (or are too close to split): renumber.
  const changes: NotebookChange[] = [];
  after.forEach((n, i) => {
    const order = i + 1;
    if (n.id === id) changes.push({ id, parentId, sortOrder: order });
    else if (n.sortOrder !== order) changes.push({ id: n.id, parentId, sortOrder: order });
  });
  return changes;
}

/**
 * Plans a keyboard move. `up`/`down` swap places with the neighbouring
 * sibling, `in` makes the notebook the last child of the sibling above it,
 * and `out` places it right after its parent. Returns `null` when there is
 * nowhere to go in that direction.
 */
export function planKeyMove(notebooks: Shape[], id: string, move: KeyMove): NotebookChange[] | null {
  const moving = notebooks.find((n) => n.id === id);
  if (!moving) return null;
  const siblings = siblingsOf(notebooks, moving.parentId);
  const i = siblings.findIndex((n) => n.id === id);
  let plan: NotebookChange[] | null = null;
  if (move === "up" && i > 0) plan = planNotebookMove(notebooks, id, siblings[i - 1].id, "before");
  if (move === "down" && i < siblings.length - 1) plan = planNotebookMove(notebooks, id, siblings[i + 1].id, "after");
  if (move === "in" && i > 0) plan = planNotebookMove(notebooks, id, siblings[i - 1].id, "inside");
  if (move === "out" && moving.parentId !== null) plan = planNotebookMove(notebooks, id, moving.parentId, "after");
  return plan && plan.length > 0 ? plan : null;
}

/** Which part of a row the pointer is over: top quarter, bottom quarter, or middle. */
export function dropPositionAt(offsetY: number, height: number): DropPosition {
  if (height <= 0) return "inside";
  const ratio = offsetY / height;
  if (ratio < 0.25) return "before";
  if (ratio > 0.75) return "after";
  return "inside";
}

/** The notebook list with planned changes applied. */
export function withChanges<T extends Shape>(notebooks: T[], changes: NotebookChange[]): T[] {
  const byId = new Map(changes.map((c) => [c.id, c]));
  return notebooks.map((n) => {
    const c = byId.get(n.id);
    return c ? { ...n, parentId: c.parentId, sortOrder: c.sortOrder } : n;
  });
}

/** Plain-language placement for screen reader announcements, e.g. "Biology, 2 of 3 in Science". */
export function describePlacement(notebooks: Shape[], id: string): string {
  const nb = notebooks.find((n) => n.id === id);
  if (!nb) return "";
  const siblings = siblingsOf(notebooks, nb.parentId);
  const parent = nb.parentId ? notebooks.find((n) => n.id === nb.parentId) : undefined;
  const where = parent ? `in ${parent.name}` : "at the top level";
  return `${nb.name}, ${siblings.findIndex((n) => n.id === id) + 1} of ${siblings.length} ${where}`;
}
