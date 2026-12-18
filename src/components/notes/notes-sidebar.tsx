"use client";

import { useState } from "react";
import {
  Archive,
  ChevronRight,
  FileText,
  FolderOpen,
  FolderPlus,
  Inbox,
  MoreHorizontal,
  Pin,
  Trash2,
} from "lucide-react";
import { createNotebook, deleteNotebook, deleteTag, wouldCycle } from "@/lib/actions";
import { update } from "@/lib/local/repo";
import type { Notebook, Tag } from "@/lib/model";
import { useDb } from "../app-provider";
import { useToast } from "../toast";
import { Button, IconButton, Input, Modal, TAG_COLORS, TagDot, cn } from "../ui";
import type { NotesData } from "./use-notes-data";

export interface NotesFilter {
  view: "all" | "pinned" | "unfiled" | "archive" | "trash";
  notebookId: string | null;
  tagId: string | null;
}

export function NotesSidebar({
  data,
  filter,
  counts,
  onFilter,
}: {
  data: NotesData;
  filter: NotesFilter;
  counts: Record<string, number>;
  onFilter: (f: NotesFilter) => void;
}) {
  const db = useDb();
  const notify = useToast();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ mode: "create" | "rename"; parentId: string | null; notebook?: Notebook } | null>(null);
  const [editingTag, setEditingTag] = useState<Tag | null>(null);

  const children = (parentId: string | null) => data.notebooks.filter((n) => n.parentId === parentId);
  const views: { view: NotesFilter["view"]; label: string; icon: typeof FileText }[] = [
    { view: "all", label: "All notes", icon: FileText },
    { view: "pinned", label: "Pinned", icon: Pin },
    { view: "unfiled", label: "Unfiled", icon: Inbox },
    { view: "archive", label: "Archive", icon: Archive },
    { view: "trash", label: "Trash", icon: Trash2 },
  ];

  const select = (f: Partial<NotesFilter>) => onFilter({ view: "all", notebookId: null, tagId: null, ...f });

  function renderNotebook(nb: Notebook, depth: number) {
    const kids = children(nb.id);
    const open = expanded.has(nb.id);
    const active = filter.notebookId === nb.id;
    return (
      <li key={nb.id}>
        <div
          className={cn(
            "group flex items-center rounded-lg pr-1 text-sm",
            active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
          )}
          style={{ paddingLeft: depth * 12 }}
        >
          <button
            type="button"
            aria-label={open ? "Collapse" : "Expand"}
            onClick={() =>
              setExpanded((s) => {
                const next = new Set(s);
                if (next.has(nb.id)) next.delete(nb.id);
                else next.add(nb.id);
                return next;
              })
            }
            className={cn("p-1.5", kids.length === 0 && "invisible")}
          >
            <ChevronRight size={13} className={cn("transition-transform", open && "rotate-90")} />
          </button>
          <button
            type="button"
            onClick={() => select({ notebookId: nb.id })}
            className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
          >
            <FolderOpen size={15} className="shrink-0" />
            <span className="truncate">{nb.name}</span>
            <span className="ml-auto text-xs opacity-60">{counts[nb.id] ?? ""}</span>
          </button>
          <IconButton
            label={`Edit ${nb.name}`}
            className="h-6 w-6 opacity-0 group-hover:opacity-100 focus:opacity-100"
            onClick={() => setEditing({ mode: "rename", parentId: nb.parentId, notebook: nb })}
          >
            <MoreHorizontal size={14} />
          </IconButton>
        </div>
        {open && kids.length > 0 && <ul>{kids.map((k) => renderNotebook(k, depth + 1))}</ul>}
      </li>
    );
  }

  return (
    <nav aria-label="Notebooks and tags" className="space-y-6 p-3">
      <ul className="space-y-0.5">
        {views.map(({ view, label, icon: Icon }) => {
          const active = filter.view === view && !filter.notebookId && !filter.tagId;
          return (
            <li key={view}>
              <button
                type="button"
                onClick={() => select({ view })}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm",
                  active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                <Icon size={15} />
                {label}
                <span className="ml-auto text-xs opacity-60">{counts[`view:${view}`] ?? ""}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <div>
        <div className="mb-1 flex items-center justify-between px-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Notebooks</h3>
          <IconButton label="New notebook" className="h-6 w-6" onClick={() => setEditing({ mode: "create", parentId: null })}>
            <FolderPlus size={14} />
          </IconButton>
        </div>
        {data.notebooks.length === 0 ? (
          <p className="px-2.5 text-xs text-muted">Group notes into notebooks. They nest like folders.</p>
        ) : (
          <ul className="space-y-0.5">{children(null).map((n) => renderNotebook(n, 0))}</ul>
        )}
      </div>

      <div>
        <h3 className="mb-1 px-2.5 text-xs font-semibold uppercase tracking-wide text-muted">Tags</h3>
        {data.tags.length === 0 ? (
          <p className="px-2.5 text-xs text-muted">Add tags from a note&apos;s header.</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5 px-1.5">
            {data.tags.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => select({ tagId: filter.tagId === t.id ? null : t.id })}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setEditingTag(t);
                  }}
                  onDoubleClick={() => setEditingTag(t)}
                  title="Click to filter, double-click to edit"
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
                    filter.tagId === t.id
                      ? "border-accent bg-accent-soft text-accent"
                      : "border-border text-muted hover:text-fg",
                  )}
                >
                  <TagDot color={t.color} />
                  {t.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <NotebookDialog
        state={editing}
        notebooks={data.notebooks}
        onClose={() => setEditing(null)}
        onSave={async (name, parentId) => {
          if (!editing) return;
          if (editing.mode === "create") {
            const nb = await createNotebook(db, name, parentId);
            if (parentId) setExpanded((s) => new Set(s).add(parentId));
            select({ notebookId: nb.id });
          } else if (editing.notebook) {
            if (wouldCycle(editing.notebook.id, parentId, data.notebooks)) {
              notify("A notebook can't go inside itself.", { tone: "error" });
              return;
            }
            await update(db, "notebooks", editing.notebook.id, { name: name.trim() || editing.notebook.name, parentId });
          }
          setEditing(null);
        }}
        onAddChild={(parent) => setEditing({ mode: "create", parentId: parent.id })}
        onDelete={async (nb) => {
          const moved = await deleteNotebook(db, nb.id);
          if (filter.notebookId === nb.id) select({});
          notify(moved ? `Notebook deleted. ${moved} note${moved === 1 ? "" : "s"} moved to Unfiled.` : "Notebook deleted.");
          setEditing(null);
        }}
      />

      <TagDialog
        tag={editingTag}
        onClose={() => setEditingTag(null)}
        onSave={async (name, color) => {
          if (editingTag) await update(db, "tags", editingTag.id, { name: name.trim() || editingTag.name, color });
          setEditingTag(null);
        }}
        onDelete={async () => {
          if (!editingTag) return;
          await deleteTag(db, editingTag.id);
          if (filter.tagId === editingTag.id) select({});
          setEditingTag(null);
        }}
      />
    </nav>
  );
}

function NotebookDialog({
  state,
  notebooks,
  onClose,
  onSave,
  onDelete,
  onAddChild,
}: {
  state: { mode: "create" | "rename"; parentId: string | null; notebook?: Notebook } | null;
  notebooks: Notebook[];
  onClose: () => void;
  onSave: (name: string, parentId: string | null) => void;
  onDelete: (nb: Notebook) => void;
  onAddChild: (nb: Notebook) => void;
}) {
  const key = state ? `${state.mode}:${state.notebook?.id ?? state.parentId ?? "root"}` : "closed";
  return (
    <Modal open={state !== null} onClose={onClose} title={state?.mode === "rename" ? "Edit notebook" : "New notebook"}>
      {state && <NotebookForm key={key} state={state} notebooks={notebooks} onSave={onSave} onDelete={onDelete} onAddChild={onAddChild} />}
    </Modal>
  );
}

function NotebookForm({
  state,
  notebooks,
  onSave,
  onDelete,
  onAddChild,
}: {
  state: { mode: "create" | "rename"; parentId: string | null; notebook?: Notebook };
  notebooks: Notebook[];
  onSave: (name: string, parentId: string | null) => void;
  onDelete: (nb: Notebook) => void;
  onAddChild: (nb: Notebook) => void;
}) {
  const [name, setName] = useState(state.notebook?.name ?? "");
  const [parentId, setParentId] = useState<string | null>(state.parentId);
  const [confirm, setConfirm] = useState(false);
  const options = notebooks.filter((n) => !state.notebook || !wouldCycle(state.notebook.id, n.id, notebooks));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(name, parentId);
      }}
      className="space-y-4"
    >
      <div>
        <label className="mb-1.5 block text-sm font-medium" htmlFor="nb-name">
          Name
        </label>
        <Input id="nb-name" data-autofocus value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="e.g. Biology" />
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-medium" htmlFor="nb-parent">
          Inside
        </label>
        <select
          id="nb-parent"
          value={parentId ?? ""}
          onChange={(e) => setParentId(e.target.value || null)}
          className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm"
        >
          <option value="">Top level</option>
          {options.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        {state.mode === "rename" && state.notebook ? (
          <div className="flex gap-2">
            {confirm ? (
              <Button variant="danger" size="sm" onClick={() => onDelete(state.notebook!)}>
                Delete notebook, keep notes
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setConfirm(true)}>
                <Trash2 size={14} /> Delete
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => onAddChild(state.notebook!)}>
              <FolderPlus size={14} /> Sub-notebook
            </Button>
          </div>
        ) : (
          <span />
        )}
        <Button type="submit" variant="primary">
          {state.mode === "rename" ? "Save" : "Create"}
        </Button>
      </div>
    </form>
  );
}

function TagDialog({
  tag,
  onClose,
  onSave,
  onDelete,
}: {
  tag: Tag | null;
  onClose: () => void;
  onSave: (name: string, color: string) => void;
  onDelete: () => void;
}) {
  return (
    <Modal open={tag !== null} onClose={onClose} title="Edit tag">
      {tag && <TagForm key={tag.id} tag={tag} onSave={onSave} onDelete={onDelete} />}
    </Modal>
  );
}

function TagForm({ tag, onSave, onDelete }: { tag: Tag; onSave: (n: string, c: string) => void; onDelete: () => void }) {
  const [name, setName] = useState(tag.name);
  const [color, setColor] = useState(tag.color);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(name, color);
      }}
    >
      <Input data-autofocus value={name} onChange={(e) => setName(e.target.value)} maxLength={64} aria-label="Tag name" />
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
        {Object.keys(TAG_COLORS).map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={color === c}
            aria-label={c}
            onClick={() => setColor(c)}
            className={cn("h-7 w-7 rounded-full", TAG_COLORS[c], color === c && "ring-2 ring-accent ring-offset-2 ring-offset-surface")}
          />
        ))}
      </div>
      <div className="flex justify-between">
        <Button variant="ghost" size="sm" onClick={onDelete}>
          <Trash2 size={14} /> Delete tag
        </Button>
        <Button type="submit" variant="primary">
          Save
        </Button>
      </div>
    </form>
  );
}
