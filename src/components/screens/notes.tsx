"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Filter, Pin, Plus, Trash2 } from "lucide-react";
import { useDb } from "@/components/app-provider";
import { startDrag } from "@/components/notes/drag";
import { NoteEditor } from "@/components/notes/note-editor";
import { NotesSidebar, type NotesFilter } from "@/components/notes/notes-sidebar";
import { useNotesData } from "@/components/notes/use-notes-data";
import { useMacKeys } from "@/components/shortcut-sheet";
import { useToast } from "@/components/toast";
import { Button, EmptyState, IconButton, Modal, Spinner, TagDot, cn } from "@/components/ui";
import { createNote, descendantIds, emptyTrash, isPurged, setNoteTags } from "@/lib/actions";
import type { Note } from "@/lib/model";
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

function NotesWorkspace() {
  const db = useDb();
  const router = useRouter();
  const params = useSearchParams();
  const notify = useToast();
  const mac = useMacKeys();
  const data = useNotesData();
  const filter = readFilter(params);
  const selectedId = params.get("id");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const creating = useRef(false);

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
    return data.notes
      .filter((n) => {
        if (filter.view === "trash") return n.deletedAt !== null && !isPurged(n);
        if (n.deletedAt !== null) return false;
        if (filter.view === "archive") return n.archived;
        if (n.archived) return false;
        if (filter.view === "pinned" && !n.pinned) return false;
        if (filter.view === "unfiled" && n.notebookId && data.notebookById.has(n.notebookId)) return false;
        if (scope && !(n.notebookId && scope.has(n.notebookId))) return false;
        if (filter.tagId && !(data.tagsByNote.get(n.id) ?? []).includes(filter.tagId)) return false;
        return true;
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [data, filter.view, filter.notebookId, filter.tagId]);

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
      <aside className="hidden w-60 shrink-0 overflow-y-auto border-r border-border xl:block">{sidebar}</aside>

      <section
        className={cn(
          "flex min-h-0 w-full flex-col border-r border-border lg:w-80 lg:shrink-0",
          selected && "hidden lg:flex",
        )}
        aria-label="Notes"
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <IconButton label="Notebooks and tags" className="xl:hidden" onClick={() => setFiltersOpen(true)}>
            <Filter size={17} />
          </IconButton>
          <h1 className="min-w-0 flex-1 truncate font-semibold">{heading}</h1>
          <span className="text-xs text-muted">{visible.length}</span>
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
            <IconButton label="New note" onClick={() => void newNote()} className="text-accent">
              <Plus size={18} />
            </IconButton>
          )}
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
            <ul className="divide-y divide-border">
              {visible.map((n) => {
                const tagIds = data.tagsByNote.get(n.id) ?? [];
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      draggable={filter.view !== "trash"}
                      onDragStart={(e) => startDrag(e, "note", n.id)}
                      onClick={() => navigate({ id: n.id })}
                      className={cn(
                        "block w-full px-4 py-3 text-left transition-colors",
                        n.id === selectedId ? "bg-accent-soft" : "hover:bg-surface-2",
                      )}
                    >
                      <div className="flex items-center gap-1.5">
                        {n.pinned && <Pin size={12} className="shrink-0 text-accent" />}
                        <p className="truncate text-sm font-medium">{displayTitle(n.title, n.content)}</p>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted">
                        {excerpt(n.content, 140) || "No content"}
                      </p>
                      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted">
                        <span>{relativeTime(n.updatedAt)}</span>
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
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <section className={cn("min-h-0 min-w-0 flex-1 flex-col", selected ? "flex" : "hidden lg:flex")} aria-label="Editor">
        {selected ? (
          <NoteEditor
            key={selected.id}
            note={selected}
            data={data}
            onBack={() => navigate({ id: null })}
            onOpenNote={(id) => navigate({ id })}
          />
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
