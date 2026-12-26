"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useRef, useState } from "react";
import { Bookmark as BookmarkIcon, Check, ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { useListFocus } from "@/components/use-list-focus";
import { useToast } from "@/components/toast";
import { Badge, Button, EmptyState, IconButton, Input, Modal, Spinner, Textarea, cn } from "@/components/ui";
import { isSafeUrl, normaliseUrl, saveBookmark } from "@/lib/actions";
import { remove, update } from "@/lib/local/repo";
import type { Bookmark } from "@/lib/model";
import { sharedLink } from "@/lib/share";
import { relativeTime } from "@/lib/text";

export function BookmarksScreen() {
  return (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
      <Bookmarks />
    </Suspense>
  );
}

type Filter = "all" | "unread" | "read";

const FILTER_LABELS: Record<Filter, string> = { all: "All", unread: "To read", read: "Read" };

function Bookmarks() {
  const { db } = useApp();
  const notify = useToast();
  const params = useSearchParams();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [tag, setTag] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Bookmark | "new" | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { list, listProps } = useListFocus(heading);

  const bookmarks = useLiveQuery(
    () => db.bookmarks.filter((b) => b.deletedAt === null).reverse().sortBy("createdAt"),
    [db],
  );
  const notebooks = useLiveQuery(() => db.notebooks.filter((n) => n.deletedAt === null).toArray(), [db], []);

  // Deep links: ?new=1 opens the form, ?id= opens a bookmark, and ?url=,
  // ?text= and ?title= open the form filled in (share_target in the manifest).
  const paramNew = params.get("new");
  const paramId = params.get("id");
  const [handledParam, setHandledParam] = useState<string | null>(null);
  const shared = sharedLink(params);
  const paramKey = shared ? `shared ${params}` : paramNew === "1" ? "new" : paramId;
  if (paramKey !== handledParam && bookmarks) {
    // Cleared once the URL moves on, so the same link works again next time.
    setHandledParam(paramKey);
    if (shared || paramKey === "new") setEditing("new");
    else if (paramKey) {
      const target = bookmarks.find((b) => b.id === paramId);
      if (target) setEditing(target);
    }
  }

  const allTags = useMemo(() => [...new Set((bookmarks ?? []).flatMap((b) => b.tags))].sort(), [bookmarks]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (bookmarks ?? []).filter((b) => {
      if (filter === "unread" && b.read) return false;
      if (filter === "read" && !b.read) return false;
      if (tag && !b.tags.includes(tag)) return false;
      if (q && !`${b.title} ${b.url} ${b.description} ${b.tags.join(" ")}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [bookmarks, filter, tag, query]);

  function close() {
    setEditing(null);
    if (paramKey) router.replace("/app/bookmarks");
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-8 sm:py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 ref={heading} tabIndex={-1} className="font-serif text-3xl tracking-tight outline-none">Saved</h1>
          <p className="mt-1 text-sm text-muted">Articles, videos and references worth coming back to.</p>
        </div>
        <Button variant="primary" onClick={() => setEditing("new")}>
          <Plus size={16} /> Save a link
        </Button>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-sm" role="group" aria-label="Show">
          {(["all", "unread", "read"] as Filter[]).map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              type="button"
              onClick={() => setFilter(f)}
              className={cn("rounded-md px-3 py-1.5", filter === f ? "bg-surface-2 font-medium" : "text-muted")}
            >
              {FILTER_LABELS[f]}
            </button>
          ))}
        </div>
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter saved links" aria-label="Filter" className="sm:max-w-xs" />
      </div>
      {allTags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {allTags.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tag === t}
              onClick={() => setTag(tag === t ? null : t)}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-xs",
                tag === t ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:text-fg",
              )}
            >
              #{t}
            </button>
          ))}
        </div>
      )}

      {bookmarks === undefined ? (
        <div className="flex justify-center p-10">
          <Spinner />
        </div>
      ) : visible.length === 0 ? (
        <EmptyState icon={<BookmarkIcon size={22} />} title={bookmarks.length ? "Nothing matches" : "No saved links yet"}>
          {bookmarks.length ? "Try another filter." : "Save useful resources and keep a reading list next to your notes."}
        </EmptyState>
      ) : (
        <ul ref={list} {...listProps} className="mt-5 space-y-2">
          {visible.map((b) => {
            let host = b.url;
            try {
              host = new URL(b.url).hostname.replace(/^www\./, "");
            } catch {
              /* keep raw */
            }
            const safe = isSafeUrl(b.url);
            return (
              <li key={b.id} className="group flex items-start gap-3 rounded-xl border border-border bg-surface p-4">
                <button
                  type="button"
                  aria-label={`Mark ${b.title} as ${b.read ? "unread" : "read"}`}
                  title={b.read ? "Mark as unread" : "Mark as read"}
                  onClick={() => void update(db, "bookmarks", b.id, { read: !b.read })}
                  className={cn(
                    "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                    b.read ? "border-accent bg-accent text-accent-fg" : "border-border hover:border-accent",
                  )}
                >
                  {b.read && <Check size={12} />}
                </button>
                <div className="min-w-0 flex-1">
                  {safe ? (
                    <a href={b.url} target="_blank" rel="noopener noreferrer nofollow" className={cn("font-medium hover:underline", b.read && "text-muted")}>
                      {b.title}
                    </a>
                  ) : (
                    <span className="font-medium">{b.title}</span>
                  )}
                  <p className="truncate text-xs text-muted">
                    {host} · saved {relativeTime(b.createdAt)}
                  </p>
                  {b.description && <p className="mt-1.5 line-clamp-2 text-sm text-muted">{b.description}</p>}
                  {b.tags.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {b.tags.map((t) => (
                        <Badge key={t}>#{t}</Badge>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                  {safe && (
                    <a href={b.url} target="_blank" rel="noopener noreferrer nofollow" aria-label={`Open ${b.title}`} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
                      <ExternalLink size={15} />
                    </a>
                  )}
                  <IconButton label={`Edit ${b.title}`} onClick={() => setEditing(b)}>
                    <Pencil size={15} />
                  </IconButton>
                  <IconButton
                    label={`Delete ${b.title}`}
                    onClick={async () => {
                      await remove(db, "bookmarks", [b.id]);
                      notify("Link deleted.", { action: { label: "Undo", run: () => void update(db, "bookmarks", b.id, { deletedAt: null }) } });
                    }}
                  >
                    <Trash2 size={15} />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={editing !== null} onClose={close} title={editing === "new" ? "Save a link" : "Edit link"}>
        {editing !== null && (
          <BookmarkForm
            key={editing === "new" ? `new ${paramKey}` : editing.id}
            initial={editing === "new" ? (shared ?? {}) : editing}
            notebooks={notebooks.map((n) => ({ id: n.id, name: n.name }))}
            onSave={async (values) => {
              await saveBookmark(db, { ...values, id: editing === "new" ? undefined : editing.id });
              notify(editing === "new" ? "Saved." : "Updated.");
              close();
            }}
          />
        )}
      </Modal>
    </div>
  );
}

function BookmarkForm({
  initial,
  notebooks,
  onSave,
}: {
  initial: Partial<Bookmark>;
  notebooks: { id: string; name: string }[];
  onSave: (v: Pick<Bookmark, "url" | "title" | "description" | "tags" | "notebookId">) => Promise<void>;
}) {
  const [url, setUrl] = useState(initial.url ?? "");
  const [title, setTitle] = useState(initial.title ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [tags, setTags] = useState((initial.tags ?? []).join(", "));
  const [notebookId, setNotebookId] = useState(initial.notebookId ?? "");
  const valid = isSafeUrl(normaliseUrl(url));

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        void onSave({ url, title, description, tags: tags.split(","), notebookId: notebookId || null });
      }}
    >
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">Link</span>
        <Input data-autofocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" inputMode="url" required />
        {url && !valid && <span className="mt-1 block text-xs text-danger">Enter a web address starting with http or https.</span>}
      </label>
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">Title</span>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Defaults to the site name" maxLength={500} />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">Notes</span>
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Why is this worth keeping?" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Tags</span>
          <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="comma, separated" />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Notebook</span>
          <select value={notebookId} onChange={(e) => setNotebookId(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm">
            <option value="">None</option>
            {notebooks.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={!valid}>
          Save
        </Button>
      </div>
    </form>
  );
}
