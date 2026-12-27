import type { Note } from "./model";
import { displayTitle } from "./text";

/** The orders the notes list can be shown in. */
export const NOTE_SORTS = {
  updated: "Last edited",
  created: "Date created",
  title: "Title",
} as const;

export type NoteSort = keyof typeof NOTE_SORTS;

export const DEFAULT_NOTE_SORT: NoteSort = "updated";

export function isNoteSort(value: unknown): value is NoteSort {
  return typeof value === "string" && Object.hasOwn(NOTE_SORTS, value);
}

// Made once: comparing through a collator is much faster than localeCompare.
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Notes in the chosen order, pinned ones always first. Dates run from newest
 * to oldest; titles from A to Z, as shown in the list (an untitled note goes by
 * its first line), with "Lecture 2" before "Lecture 10".
 */
export function sortNotes(notes: Note[], sort: NoteSort): Note[] {
  const pinnedFirst = (a: Note, b: Note) => Number(b.pinned) - Number(a.pinned);
  const newestFirst = (a: Note, b: Note) => b.updatedAt - a.updatedAt;
  if (sort === "title") {
    const titles = new Map(notes.map((n) => [n.id, displayTitle(n.title, n.content)]));
    return [...notes].sort(
      (a, b) => pinnedFirst(a, b) || byName.compare(titles.get(a.id)!, titles.get(b.id)!) || newestFirst(a, b),
    );
  }
  if (sort === "created") {
    return [...notes].sort((a, b) => pinnedFirst(a, b) || b.createdAt - a.createdAt || newestFirst(a, b));
  }
  return [...notes].sort((a, b) => pinnedFirst(a, b) || newestFirst(a, b));
}
