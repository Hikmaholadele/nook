import { newId, type Note } from "../model";
import { displayTitle } from "../text";
import { mergeText } from "./text-merge";

const COPY_SUFFIX = " (conflict copy)";
const MAX_TITLE = 500;

const isEmptied = (n: Note) => n.deletedAt !== null && !n.title && !n.content;

export interface NoteMerge {
  note: Note;
  /** The version whose text could not be merged, as a new note. */
  copy: Note | null;
}

/**
 * Combines two edits of the same note that both started from `base`.
 *
 * A field only one side changed takes that change. When both changed the same
 * field the later edit wins, except for the text: its lines are merged, and
 * if both rewrote the same lines, the later text stays in the note and the
 * other is returned as a separate copy, so nothing written is lost.
 *
 * `remote` is what the server has, `local` the edit it has not seen.
 */
export function mergeNote(base: Note, local: Note, remote: Note, now = Date.now()): NoteMerge {
  const [later, earlier] = local.updatedAt >= remote.updatedAt ? [local, remote] : [remote, local];
  const updatedAt = Math.max(local.updatedAt, remote.updatedAt) + 1;

  // Emptying the trash is final unless the note was edited afterwards.
  if (isEmptied(local) || isEmptied(remote)) return { note: { ...later, updatedAt }, copy: null };

  const pick = <K extends keyof Note>(key: K): Note[K] =>
    local[key] === base[key] ? remote[key] : remote[key] === base[key] ? local[key] : later[key];

  const content = mergeText(base.content, remote.content, local.content);
  const editedLater = later.title !== base.title || later.content !== base.content;
  const note: Note = {
    ...remote,
    notebookId: pick("notebookId"),
    title: pick("title"),
    content: content ?? later.content,
    pinned: pick("pinned"),
    archived: pick("archived"),
    // Writing in a note after it was deleted elsewhere brings it back.
    deletedAt: later.deletedAt === null && editedLater ? null : pick("deletedAt"),
    updatedAt,
  };
  if (content !== null) return { note, copy: null };

  const name = displayTitle(earlier.title, earlier.content);
  return {
    note,
    copy: {
      ...earlier,
      id: newId(),
      title: name.slice(0, MAX_TITLE - COPY_SUFFIX.length) + COPY_SUFFIX,
      notebookId: note.notebookId,
      pinned: false,
      archived: note.archived,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    },
  };
}

/** Whether two versions of a note hold the same data, whenever they were saved. */
export function sameNote(a: Note, b: Note): boolean {
  return (
    a.notebookId === b.notebookId &&
    a.title === b.title &&
    a.content === b.content &&
    a.pinned === b.pinned &&
    a.archived === b.archived &&
    a.deletedAt === b.deletedAt
  );
}
