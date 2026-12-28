"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, memo, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Check, FileText, Folder, ListChecks, Pin, Plus, Trash2 } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { BulkBar } from "@/components/notes/bulk-bar";
import { startDrag } from "@/components/notes/drag";
import { NoteEditor } from "@/components/notes/note-editor";
import { NotesSidebar, type NotesFilter } from "@/components/notes/notes-sidebar";
import { useNotesData } from "@/components/notes/use-notes-data";
import { useSelection } from "@/components/notes/use-selection";
import { useMacKeys } from "@/components/shortcut-sheet";
import { SwipeToDelete } from "@/components/swipe-to-delete";
import { useListFocus } from "@/components/use-list-focus";
import { useToast } from "@/components/toast";
import { Button, EmptyState, Modal, Spinner, TagDot, cn } from "@/components/ui";
import { createNote, descendantIds, deleteNote, emptyTrash, isPurged, restoreNote, setNoteTags } from "@/lib/actions";
import type { Note } from "@/lib/model";
import { NOTE_SORTS, sortNotes, type NoteSort } from "@/lib/note-sort";
import { shortcutLabel } from "@/lib/shortcuts";
import { displayTitle, excerpt, relativeTime } from "@/lib/text";

export function NotesScreen() {
  return (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
      <NotesWorkspace />
    </Suspense>
  );
}

function readFilter(params: URLSearchParams): NotesFilter {
  const view = params.get("view");
  return {
    view: view === "pinned" || view === "unfiled" || view === "archive" || view === "trash" ? view : "all",
    notebookId: params.get("notebook"),
    tagId: params.get("tag"),
  };
}

/** Remembered, because the whole list is drawn again on every save and reading the Markdown of each note is slow. */
const Excerpt = memo(function Excerpt({ content }: { content: string }) {
  return <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted">{excerpt(content, 140) || "No content"}</p>;
});

/** The buttons above the list: an icon with its name, because icons alone were hard to tell apart. */
const LIST_BUTTON = "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors";

/** Looks like the other list buttons; the menu is the browser's own, so it suits phones and the keyboard. */
function SortPicker({ value, onChange }: { value: NoteSort; onChange: (sort: NoteSort) => void }) {
  return (
    <span className={cn(LIST_BUTTON, "relative text-muted has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent hover:bg-surface-2 hover:text-fg")}>
      <ArrowUpDown size={15} aria-hidden />
      <span aria-hidden>Sort</span>
      <select
        aria-label="Sort notes by"
        title={`Sorted by ${NOTE_SORTS[value].toLowerCase()}`}
        value={value}
        onChange={(e) => onChange(e.target.value as NoteSort)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      >
        {Object.entries(NOTE_SORTS).map(([id, label]) => (
          <option key={id} value={id} className="bg-surface text-fg">
            {label}
          </option>
        ))}
      </select>
    </span>
  );
}

function NotesWorkspace() {
  const { db, settings, updateSettings } = useApp();
  const sort = settings.noteSort;
  const router = useRouter();
  const params = useSearchParams();
  const notify = useToast();
  const mac = useMacKeys();
  const data = useNotesData();
  const filter = useMemo(() => readFilter(params), [params]);
  const selectedId = params.get("id");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const creating = useRef(false);
  const selectButton = useRef<HTMLButtonElement>(null);
  const closed = useRef<{ id: string; index: number } | null>(null);
  const { list, listProps } = useListFocus(selectButton);

  function navigate(next: { filter?: NotesFilter; id?: string | null }) {
    const f = next.filter ?? filter;
    const q = new URLSearchParams();
    if (f.view !== "all") q.set("view", f.view);
    if (f.notebookId) q.set("notebook", f.notebookId);
    if (f.tagId) q.set("tag", f.tagId);
    const id = next.id === undefined ? selectedId : next.id;
    if (id) q.set("id", id);
    router.replace(`/app/notes${q.size ? `?${q}` : ""}`, { scroll: false });
  }

  async function newNote() {
    const note = await createNote(db, { notebookId: filter.notebookId });
    if (filter.tagId) await setNoteTags(db, note.id, [filter.tagId]);
    navigate({ id: note.id });
  }

  // Support /app/notes?new=1 (PWA shortcut).
  useEffect(() => {
    if (params.get("new") === "1" && !creating.current) {
      creating.current = true;
      void createNote(db).then((n) => router.replace(`/app/notes?id=${n.id}`));
    }
  }, [params, db, router]);

  const visible = useMemo(() => {
    const scope = filter.notebookId ? descendantIds(filter.notebookId, data.notebooks) : null;
    const shown = data.notes.filter((n) => {
      if (filter.view === "trash") return n.deletedAt !== null && !isPurged(n);
      if (n.deletedAt !== null) return false;
      if (filter.view === "archive") return n.archived;
      if (n.archived) return false;
      if (filter.view === "pinned" && !n.pinned) return false;
      if (filter.view === "unfiled" && n.notebookId && data.notebookById.has(n.notebookId)) return false;
      if (scope && !(n.notebookId && scope.has(n.notebookId))) return false;
      if (filter.tagId && !(data.tagsByNote.get(n.id) ?? []).includes(filter.tagId)) return false;
      return true;
    });
    return sortNotes(shown, sort);
  }, [data, filter.view, filter.notebookId, filter.tagId, sort]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    let all = 0;
    let pinned = 0;
    let unfiled = 0;
    for (const n of data.notes) {
      if (n.deletedAt !== null || n.archived) continue;
      all++;
      if (n.pinned) pinned++;
      if (!n.notebookId || !data.notebookById.has(n.notebookId)) unfiled++;
      if (n.notebookId) c[n.notebookId] = (c[n.notebookId] ?? 0) + 1;
    }
    c["view:all"] = all;
    c["view:pinned"] = pinned;
    c["view:unfiled"] = unfiled;
    return c;
  }, [data]);

  const selection = useSelection(
    `${filter.view}/${filter.notebookId ?? ""}/${filter.tagId ?? ""}`,
    visible.map((n) => n.id),
  );
  const picked = visible.filter((n) => selection.has(n.id));

  /** Closes the open note and moves focus to it in the list, or to a neighbour if it is no longer there. */
  function closeNote(id: string) {
    closed.current = { id, index: Math.max(0, visible.findIndex((n) => n.id === id)) };
    navigate({ id: null });
  }

  useEffect(() => {
    const note = closed.current;
    if (!note || selectedId) return;
    closed.current = null;
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[data-note-id]") ?? [])];
    const target = items.find((el) => el.dataset.noteId === note.id) ?? items[Math.min(note.index, items.length - 1)];
    (target ?? selectButton.current)?.focus();
  }, [selectedId, list]);

  async function trashNote(id: string) {
    if (id === selectedId) navigate({ id: null });
    await deleteNote(db, id);
    notify("Moved to trash.", { action: { label: "Undo", run: () => void restoreNote(db, id) } });
  }

  function stopSelecting() {
    selection.stop();
    // The control just used is about to go away; keep keyboard users in the list.
    selectButton.current?.focus();
  }

  const selected: Note | undefined = data.notes.find((n) => n.id === selectedId && !isPurged(n));

  let heading = "All notes";
  if (filter.notebookId) heading = data.notebookById.get(filter.notebookId)?.name ?? "Notebook";
  else if (filter.tagId) heading = `#${data.tagById.get(filter.tagId)?.name ?? "tag"}`;
  else if (filter.view !== "all") heading = { pinned: "Pinned", unfiled: "Unfiled", archive: "Archive", trash: "Trash" }[filter.view];

  const sidebar = (
    <NotesSidebar
      data={data}
      filter={filter}
      counts={counts}
      onFilter={(f) => {
        setFiltersOpen(false);
        navigate({ filter: f, id: null });
      }}
    />
  );

  return (
    <div className="flex min-h-0 flex-1">
      <div className="hidden w-60 shrink-0 overflow-y-auto border-r border-border xl:block">{sidebar}</div>

      <section
        className={cn(
          "flex min-h-0 w-full flex-col border-r border-border lg:w-80 lg:shrink-0",
          selected && "hidden lg:flex",
        )}
        aria-label="Notes"
        onKeyDown={(e) => selection.keyDown(e, stopSelecting)}
      >
        <div className="flex items-center gap-2 px-4 pt-3">
          <h1 className="min-w-0 truncate font-semibold">{heading}</h1>
          <span className="flex-1 text-xs text-muted">{visible.length}</span>
          {filter.view === "trash" ? (
            visible.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  const n = await emptyTrash(db);
                  notify(`Permanently deleted ${n} note${n === 1 ? "" : "s"}.`);
                  navigate({ id: null });
                }}
              >
                <Trash2 size={14} /> Empty
              </Button>
            )
          ) : (
            <Button size="sm" variant="primary" onClick={() => void newNote()}>
              <Plus size={15} /> New note
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1 border-b border-border px-2 py-2">
          <button
            type="button"
            aria-label="Notebooks and tags"
            onClick={() => setFiltersOpen(true)}
            className={cn(LIST_BUTTON, "text-muted hover:bg-surface-2 hover:text-fg xl:hidden")}
          >
            <Folder size={15} /> Notebooks
          </button>
          <SortPicker value={sort} onChange={(noteSort) => updateSettings({ noteSort })} />
          <button
            ref={selectButton}
            type="button"
            aria-label="Select notes"
            aria-pressed={selection.active}
            aria-disabled={visible.length === 0 && !selection.active}
            title={selection.active ? "Stop selecting" : "Select notes"}
            onClick={() => {
              if (selection.active) selection.stop();
              else if (visible.length > 0) selection.start();
            }}
            className={cn(
              LIST_BUTTON,
              selection.active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-fg aria-disabled:opacity-40",
            )}
          >
            <ListChecks size={15} /> Select
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!data.loaded ? (
            <div className="flex justify-center p-8">
              <Spinner />
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              icon={<FileText size={22} />}
              title={filter.view === "trash" ? "Trash is empty" : "No notes here yet"}
              action={
                filter.view !== "trash" && (
                  <Button variant="primary" onClick={() => void newNote()}>
                    <Plus size={16} /> New note
                  </Button>
                )
              }
            >
              {filter.view === "trash" ? "Deleted notes wait here until you empty the trash." : "Capture an idea, a lecture, a reading. Markdown welcome."}
            </EmptyState>
          ) : (
            <ul ref={list} {...listProps} className="divide-y divide-border">
              {visible.map((n) => {
                const tagIds = data.tagsByNote.get(n.id) ?? [];
                const isPicked = selection.has(n.id);
                return (
                  <li key={n.id}>
                    <SwipeToDelete
                      label={`Delete ${displayTitle(n.title, n.content)}`}
                      disabled={selection.active || filter.view === "trash"}
                      onDelete={() => void trashNote(n.id)}
                      className="bg-bg"
                    >
                      <button
                        type="button"
                        data-note-id={n.id}
                        aria-current={!selection.active && n.id === selectedId ? "true" : undefined}
                        draggable={filter.view !== "trash"}
                        onDragStart={(e) => startDrag(e, "note", ...(isPicked ? picked.map((p) => p.id) : [n.id]))}
                        onClick={(e) => {
                          if (!selection.click(e, n.id, selectedId)) navigate({ id: n.id });
                        }}
                        {...(selection.active && {
                          role: "checkbox",
                          "aria-checked": isPicked,
                          "aria-label": displayTitle(n.title, n.content),
                        })}
                        className={cn(
                          "relative block w-full py-3 pr-4 text-left transition-colors",
                          selection.active ? "select-none pl-11" : "pl-4",
                          (selection.active ? isPicked : n.id === selectedId) ? "bg-accent-soft" : "hover:bg-surface-2",
                        )}
                      >
                        {selection.active && (
                          <span
                            aria-hidden
                            className={cn(
                              "absolute left-4 top-3.5 flex h-4 w-4 items-center justify-center rounded border",
                              isPicked ? "border-accent bg-accent text-accent-fg" : "border-muted",
                            )}
                          >
                            {isPicked && <Check size={12} strokeWidth={3} />}
                          </span>
                        )}
                        <div className="flex items-center gap-1.5">
                          {n.pinned && (
                            <>
                              <Pin size={12} className="shrink-0 text-accent" />
                              <span className="sr-only">Pinned: </span>
                            </>
                          )}
                          <p className="truncate text-sm font-medium">{displayTitle(n.title, n.content)}</p>
                        </div>
                        <Excerpt content={n.content} />
                        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted">
                          <span>{sort === "created" ? `Created ${relativeTime(n.createdAt)}` : relativeTime(n.updatedAt)}</span>
                          {n.notebookId && data.notebookById.get(n.notebookId) && !filter.notebookId && (
                            <span className="truncate">· {data.notebookById.get(n.notebookId)!.name}</span>
                          )}
                          {tagIds.slice(0, 3).map((id) => {
                            const t = data.tagById.get(id);
                            return t ? (
                              <span key={id} className="inline-flex items-center gap-1">
                                <TagDot color={t.color} />
                                {t.name}
                              </span>
                            ) : null;
                          })}
                        </div>
                      </button>
                    </SwipeToDelete>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {selection.active && (
          <BulkBar
            notes={picked}
            total={visible.length}
            data={data}
            inTrash={filter.view === "trash"}
            onSelectAll={selection.all}
            onSelectNone={selection.none}
            onTrash={(ids) => {
              if (selectedId && ids.includes(selectedId)) navigate({ id: null });
            }}
            onDone={stopSelecting}
          />
        )}
      </section>

      <section className={cn("min-h-0 min-w-0 flex-1 flex-col", selected ? "flex" : "hidden lg:flex")} aria-label="Editor">
        {selected ? (
          <>
            {/* The list and its heading are hidden while a note is open on a small screen. */}
            <h1 className="sr-only lg:hidden">{displayTitle(selected.title, selected.content)}</h1>
            <NoteEditor
              key={selected.id}
              note={selected}
              data={data}
              onBack={() => closeNote(selected.id)}
              onOpenNote={(id) => navigate({ id })}
            />
          </>
        ) : (
          <EmptyState icon={<FileText size={22} />} title="Select a note" action={<Button onClick={() => void newNote()}><Plus size={16} /> New note</Button>}>
            Or press {shortcutLabel("global.palette", mac)} to search everything.
          </EmptyState>
        )}
      </section>

      <Modal open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Browse">
        <div className="-mx-3 -my-3">{sidebar}</div>
      </Modal>
    </div>
  );
}
