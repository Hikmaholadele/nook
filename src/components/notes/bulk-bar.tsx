"use client";

import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes } from "react";
import { Archive, ArchiveRestore, FolderInput, Pin, PinOff, RotateCcw, Tag as TagIcon, Trash2 } from "lucide-react";
import { ensureTag } from "@/lib/actions";
import type { Note, Notebook } from "@/lib/model";
import {
  archiveNotes,
  moveNotes,
  pinNotes,
  restoreNotes,
  retagNotes,
  trashNotes,
  type BulkChange,
} from "@/lib/note-bulk";
import { countNotes } from "@/lib/text";
import { useDb } from "../app-provider";
import { useToast } from "../toast";
import { Button, Input, Modal, TagDot } from "../ui";
import type { NotesData } from "./use-notes-data";

/** An icon with a short name under it. `label` is the full name, and has to contain the short one. */
function BulkButton({
  label,
  text = label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; text?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="flex min-w-13 flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40"
      {...props}
    >
      {children}
      {text}
    </button>
  );
}

/** Actions for the notes selected in the list. `onDone` runs after each one. */
export function BulkBar({
  notes,
  total,
  data,
  inTrash,
  onSelectAll,
  onSelectNone,
  onTrash,
  onDone,
}: {
  notes: Note[];
  /** Notes in the list, selected or not. */
  total: number;
  data: NotesData;
  inTrash: boolean;
  onSelectAll: () => void;
  onSelectNone: () => void;
  /** Called with the notes about to go to the trash, so an open one can be closed. */
  onTrash: (ids: string[]) => void;
  onDone: () => void;
}) {
  const db = useDb();
  const notify = useToast();
  const [dialog, setDialog] = useState<"move" | "tag" | null>(null);
  const ids = notes.map((n) => n.id);
  const none = notes.length === 0;
  const allPinned = !none && notes.every((n) => n.pinned);
  const allArchived = !none && notes.every((n) => n.archived);
  const allSelected = !none && notes.length === total;

  async function run(change: Promise<BulkChange>, message: (count: string) => string) {
    setDialog(null);
    const { count, undo } = await change;
    if (count > 0) notify(message(countNotes(count)), { action: { label: "Undo", run: () => void undo() } });
    else notify("Nothing to change.");
    onDone();
  }

  return (
    <div role="group" aria-label="Selected notes" className="border-t border-border bg-surface px-3 py-2">
      <div className="flex items-center justify-between text-sm">
        <span role="status" className="px-1 font-medium">
          {notes.length} selected
        </span>
        <Button size="sm" variant="ghost" onClick={allSelected ? onSelectNone : onSelectAll}>
          {allSelected ? "Select none" : "Select all"}
        </Button>
      </div>
      <div className="mt-1 flex items-center justify-between">
        {inTrash ? (
          <Button size="sm" disabled={none} onClick={() => void run(restoreNotes(db, ids), (n) => `Restored ${n}.`)}>
            <RotateCcw size={14} /> Restore
          </Button>
        ) : (
          <>
            <BulkButton label="Move to notebook" text="Move" disabled={none} onClick={() => setDialog("move")}>
              <FolderInput size={17} />
            </BulkButton>
            <BulkButton label="Edit tags" text="Tags" disabled={none} onClick={() => setDialog("tag")}>
              <TagIcon size={17} />
            </BulkButton>
            <BulkButton
              label={allPinned ? "Unpin" : "Pin"}
              disabled={none}
              onClick={() => void run(pinNotes(db, ids, !allPinned), (n) => `${allPinned ? "Unpinned" : "Pinned"} ${n}.`)}
            >
              {allPinned ? <PinOff size={17} /> : <Pin size={17} />}
            </BulkButton>
            <BulkButton
              label={allArchived ? "Unarchive" : "Archive"}
              disabled={none}
              onClick={() =>
                void run(archiveNotes(db, ids, !allArchived), (n) =>
                  allArchived ? `Moved ${n} out of the archive.` : `Archived ${n}.`,
                )
              }
            >
              {allArchived ? <ArchiveRestore size={17} /> : <Archive size={17} />}
            </BulkButton>
            <BulkButton
              label="Move to trash" text="Trash"
              disabled={none}
              onClick={() => {
                onTrash(ids);
                void run(trashNotes(db, ids), (n) => `Moved ${n} to trash.`);
              }}
            >
              <Trash2 size={17} />
            </BulkButton>
          </>
        )}
      </div>

      <Modal open={dialog === "move"} onClose={() => setDialog(null)} title={`Move ${countNotes(notes.length)}`}>
        <MoveForm
          notebooks={data.notebooks}
          onMove={(id) => {
            const where = id ? (data.notebookById.get(id)?.name ?? "notebook") : "Unfiled";
            void run(moveNotes(db, ids, id), (n) => `Moved ${n} to ${where}.`);
          }}
        />
      </Modal>
      <Modal open={dialog === "tag"} onClose={() => setDialog(null)} title={`Tag ${countNotes(notes.length)}`}>
        <TagsForm
          ids={ids}
          data={data}
          onApply={({ add, remove, create }) => {
            const change = async () => {
              const created = create ? [(await ensureTag(db, create)).id] : [];
              return retagNotes(db, ids, {
                add: [...new Set([...add, ...created])],
                remove: remove.filter((id) => !created.includes(id)),
              });
            };
            void run(change(), (n) => `Updated tags on ${n}.`);
          }}
        />
      </Modal>
    </div>
  );
}

/** Notebooks in sidebar order, each with its depth. */
function outline(notebooks: Notebook[], parentId: string | null = null, depth = 0): { notebook: Notebook; depth: number }[] {
  return notebooks
    .filter((n) => n.parentId === parentId)
    .flatMap((notebook) => [{ notebook, depth }, ...outline(notebooks, notebook.id, depth + 1)]);
}

function MoveForm({ notebooks, onMove }: { notebooks: Notebook[]; onMove: (notebookId: string | null) => void }) {
  const [target, setTarget] = useState("");
  const id = useId();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onMove(target || null);
      }}
    >
      <div>
        <label className="mb-1.5 block text-sm font-medium" htmlFor={id}>
          Notebook
        </label>
        <select
          id={id}
          data-autofocus
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm"
        >
          <option value="">Unfiled</option>
          {outline(notebooks).map(({ notebook, depth }) => (
            <option key={notebook.id} value={notebook.id}>
              {"\u00a0\u00a0\u00a0".repeat(depth)}
              {notebook.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary">
          Move
        </Button>
      </div>
    </form>
  );
}

function TagsForm({
  ids,
  data,
  onApply,
}: {
  ids: string[];
  data: NotesData;
  onApply: (change: { add: string[]; remove: string[]; create: string }) => void;
}) {
  /** Tags the user has ticked or unticked; the rest stay as they are on each note. */
  const [changes, setChanges] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [create, setCreate] = useState("");
  const inputId = useId();
  const pick = (on: boolean) => [...changes].filter(([, v]) => v === on).map(([id]) => id);
  const name = create.trim().replace(/^#/, "");

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onApply({ add: pick(true), remove: pick(false), create: name });
      }}
    >
      {data.tags.length > 0 && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Tags</legend>
          <ul className="max-h-60 space-y-0.5 overflow-y-auto">
            {data.tags.map((t) => {
              const tagged = ids.filter((id) => data.tagsByNote.get(id)?.includes(t.id)).length;
              const change = changes.get(t.id);
              return (
                <li key={t.id}>
                  <label className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                    <TriCheckbox
                      checked={change ?? (tagged > 0 && tagged === ids.length)}
                      mixed={change === undefined && tagged > 0 && tagged < ids.length}
                      onChange={(on) => setChanges((m) => new Map(m).set(t.id, on))}
                    />
                    <TagDot color={t.color} />
                    {t.name}
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
      <div>
        <label className="mb-1.5 block text-sm font-medium" htmlFor={inputId}>
          Add a new tag
        </label>
        <Input id={inputId} data-autofocus value={create} onChange={(e) => setCreate(e.target.value)} maxLength={64} placeholder="e.g. exam" />
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={changes.size === 0 && !name}>
          Apply
        </Button>
      </div>
    </form>
  );
}

/** A checkbox that can show "some of them" (`indeterminate` is not an HTML attribute). */
function TriCheckbox({ checked, mixed, onChange }: { checked: boolean; mixed: boolean; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 accent-[var(--accent)]"
    />
  );
}
