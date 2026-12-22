/**
 * Drag and drop between the notes list and the notebook sidebar, using the
 * native HTML drag events. Each kind of item has its own data type so drop
 * targets can tell during `dragover` (when the data itself is not readable)
 * whether they accept the drag.
 */
import type { DragEvent } from "react";

export const NOTE_DRAG_TYPE = "application/x-nook-note";
export const NOTEBOOK_DRAG_TYPE = "application/x-nook-notebook";

export type DragKind = "note" | "notebook";

/** What is being dragged, from the event's data types (lower-cased by browsers). */
export function dragKind(types: readonly string[] | DOMStringList): DragKind | null {
  const list = Array.from(types as ArrayLike<string>, (t) => t.toLowerCase());
  if (list.includes(NOTE_DRAG_TYPE)) return "note";
  if (list.includes(NOTEBOOK_DRAG_TYPE)) return "notebook";
  return null;
}

/**
 * Starts dragging one or more items. Only the private type is set (no plain text), so
 * dropping onto a text field such as the note editor inserts nothing.
 */
export function startDrag(e: DragEvent, kind: DragKind, ...ids: string[]): void {
  e.dataTransfer.setData(kind === "note" ? NOTE_DRAG_TYPE : NOTEBOOK_DRAG_TYPE, ids.join(","));
  e.dataTransfer.effectAllowed = "move";
}

/** The dragged items' ids on drop. Several notes can be dragged at once; notebooks go one at a time. */
export function droppedIds(e: DragEvent, kind: DragKind): string[] {
  return e.dataTransfer.getData(kind === "note" ? NOTE_DRAG_TYPE : NOTEBOOK_DRAG_TYPE).split(",").filter(Boolean);
}

/** Whether the pointer has left `e.currentTarget` (and not just moved onto a child). */
export function leftTarget(e: DragEvent): boolean {
  const next = e.relatedTarget;
  return !(next instanceof Node && e.currentTarget.contains(next));
}
