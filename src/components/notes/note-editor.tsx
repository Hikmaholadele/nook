"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Bold,
  Brain,
  CheckSquare,
  Code,
  Columns2,
  Download,
  Ellipsis,
  Eye,
  Heading2,
  History,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  PenLine,
  Pin,
  PinOff,
  Quote,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  createDeck,
  deleteNote,
  ensureTag,
  generateCardsFromNote,
  listDecks,
  restoreNote,
  saveNoteText,
  setNoteTags,
} from "@/lib/actions";
import { IMAGE_TYPES, ImageError, prepareImage, type PreparedImage } from "@/lib/attachments/image";
import { attachmentMarkdown } from "@/lib/attachments/refs";
import { addAttachments, imagesFor } from "@/lib/attachments/store";
import { dropDraft, keepDraft, readDraft } from "@/lib/drafts";
import { notesToMarkdownZip } from "@/lib/backup/backup";
import { extractCards } from "@/lib/cards/extract";
import { setTaskChecked } from "@/lib/markdown/tasks";
import { editorShortcut, shortcutLabel, type ShortcutId } from "@/lib/shortcuts";
import { update } from "@/lib/local/repo";
import type { Note, NoteText } from "@/lib/model";
import { noteQueue } from "@/lib/srs/queue";
import { mapOffset } from "@/lib/sync/text-merge";
import { displayTitle, relativeTime, safeFileName, wikiLinks, wordCount } from "@/lib/text";
import { useDb } from "../app-provider";
import { Markdown } from "../markdown";
import { useMacKeys } from "../shortcut-sheet";
import { useToast } from "../toast";
import { Button, IconButton, Modal, Spinner, TagDot, cn } from "../ui";
import { useNow } from "../use-now";
import { NoteImages } from "./note-images";
import type { NotesData } from "./use-notes-data";
import { VersionHistory } from "./version-history";

type Mode = "write" | "preview" | "split";

const TOOLBAR = [
  { id: "bold", label: "Bold", icon: Bold, shortcut: "editor.bold" },
  { id: "italic", label: "Italic", icon: Italic, shortcut: "editor.italic" },
  { id: "heading", label: "Heading", icon: Heading2 },
  { id: "bullets", label: "Bulleted list", icon: List },
  { id: "numbers", label: "Numbered list", icon: ListOrdered },
  { id: "checklist", label: "Checklist", icon: CheckSquare },
  { id: "quote", label: "Quote", icon: Quote },
  { id: "code", label: "Code", icon: Code },
  { id: "link", label: "Link", icon: Link2 },
] as const;
type ToolId = (typeof TOOLBAR)[number]["id"];
const SAVE_DELAY = 400;
const SAVE_FAILED = "The note could not be saved on this device.";

export function NoteEditor({
  note,
  data,
  onBack,
  onOpenNote,
}: {
  note: Note;
  data: NotesData;
  onBack: () => void;
  onOpenNote: (id: string) => void;
}) {
  const db = useDb();
  const notify = useToast();
  const mac = useMacKeys();
  /** Text from an earlier visit to this note that could not be saved: shown again, and saved now. */
  const [unsaved] = useState(() => readDraft(db, note.id));
  const [title, setTitle] = useState((unsaved?.text ?? note).title);
  const [content, setContent] = useState((unsaved?.text ?? note).content);
  const [mode, setMode] = useState<Mode>(() =>
    typeof window !== "undefined" ? ((localStorage.getItem("nook:editor-mode") as Mode) ?? "write") : "write",
  );
  const [cardsOpen, setCardsOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const dirty = useRef(unsaved !== null);
  const mounted = useRef(false);
  const imageInput = useRef<HTMLInputElement>(null);
  const [addingImages, setAddingImages] = useState(false);
  /** Always the latest text, for work that finishes after a later edit. */
  const lastPending = useRef<NoteText>({ title, content });
  const lastSaved = useRef<NoteText>(unsaved?.base ?? { title, content });
  const cursor = useRef<[number, number] | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The save being written, if any: the text it writes, and the text that was typed over. */
  const saving = useRef<{ base: NoteText; text: NoteText; done: Promise<void> } | null>(null);
  /** The last automatic save failed, and the person has been told. */
  const saveFailed = useRef(false);

  /** Shows text that was changed outside this editor, keeping the cursor where it was. */
  const adopt = useCallback((text: NoteText) => {
    const shown = lastPending.current;
    if (text.title === shown.title && text.content === shown.content) return;
    const el = textarea.current;
    if (el && document.activeElement === el && text.content !== shown.content) {
      const at = [el.selectionStart, el.selectionEnd].map((o) => mapOffset(shown.content, text.content, o));
      cursor.current = [at[0], at[1]];
    }
    lastPending.current = text;
    setTitle(text.title);
    setContent(text.content);
  }, []);

  // Changing the text from outside moves the cursor to the end; put it back.
  useLayoutEffect(() => {
    if (!cursor.current) return;
    textarea.current?.setSelectionRange(...cursor.current);
    cursor.current = null;
  }, [content]);

  // Adopt changes that arrive from sync while the user is not typing.
  useEffect(() => {
    if (dirty.current) return;
    if (note.title !== lastSaved.current.title || note.content !== lastSaved.current.content) {
      lastSaved.current = { title: note.title, content: note.content };
      adopt(lastSaved.current);
    }
  }, [note.title, note.content, adopt]);

  // Flush pending edits when leaving the note.
  useEffect(() => {
    const id = note.id;
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      if (!dirty.current) return;
      // Kept until it is saved, so that text that cannot be saved is there when the note is opened again.
      keepDraft(db, id, saving.current?.base ?? lastSaved.current, lastPending.current);
      saveNoteText(db, id, lastSaved.current, lastPending.current).then(
        () => dropDraft(db, id),
        () => notify(SAVE_FAILED, { tone: "error" }),
      );
    };
  }, [db, note.id, notify]);

  /** Writes the latest text, merged with anything a sync changed since the last save. */
  async function saveNow() {
    clearTimeout(timer.current);
    if (!dirty.current) return;
    // Asked again while it is being written, for example because the page is closing.
    if (saving.current?.text === lastPending.current) return saving.current.done;
    const current = { base: lastSaved.current, text: lastPending.current, done: writePending() };
    saving.current = current;
    try {
      await current.done;
    } finally {
      if (saving.current === current) saving.current = null;
    }
  }

  async function writePending() {
    const base = lastSaved.current;
    const next = lastPending.current;
    lastSaved.current = next;
    let stored;
    try {
      stored = await saveNoteText(db, note.id, base, next);
    } catch (err) {
      if (lastSaved.current === next) lastSaved.current = base;
      throw err;
    }
    if (stored?.conflict) {
      notify("This note was also changed on another device in the same place. The other version was kept as a conflict copy.");
    }
    // Typed on while saving: the next save starts from `next` and merges again.
    if (lastPending.current !== next) return;
    dirty.current = false;
    dropDraft(db, note.id);
    if (stored) {
      lastSaved.current = { title: stored.title, content: stored.content };
      if (mounted.current) adopt(lastSaved.current);
    }
  }

  /** Saves without being asked. Says so once if that fails; the text stays in the editor and every later edit tries again. */
  async function autosave() {
    try {
      await saveNow();
      saveFailed.current = false;
    } catch {
      if (!saveFailed.current) notify(SAVE_FAILED, { tone: "error" });
      saveFailed.current = true;
    }
  }

  const saveUnsaved = useEffectEvent(() => {
    if (unsaved) void autosave();
  });
  useEffect(() => saveUnsaved(), []);

  // Closing or reloading the page, or switching to another app on a phone, may
  // be the last chance to save. The page can be gone before the database has
  // written anything, so the text is also kept where the next visit finds it.
  const onLeave = useEffectEvent(() => {
    if (!dirty.current) return;
    // While a save is under way, `lastSaved` is not stored yet; start from what is.
    keepDraft(db, note.id, saving.current?.base ?? lastSaved.current, lastPending.current);
    void autosave();
  });
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") onLeave();
    };
    const onPageHide = () => onLeave();
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);

  /** The Save button. Typing is saved by itself too; this confirms it, and on a small screen goes back to the list. */
  async function saveAndClose() {
    try {
      await saveNow();
    } catch {
      notify(SAVE_FAILED, { tone: "error" });
      return;
    }
    notify("Note saved.", { tone: "success" });
    if (!window.matchMedia("(min-width: 64rem)").matches) onBack(); // as in `lg:`, where the list is always there
  }

  function scheduleSave(next: NoteText) {
    dirty.current = true;
    lastPending.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void autosave(), SAVE_DELAY);
  }

  const onTitle = (v: string) => {
    setTitle(v);
    scheduleSave({ title: v, content });
  };
  const onContent = (v: string) => {
    setContent(v);
    scheduleSave({ title, content: v });
  };

  /** Ticks or unticks a task list item clicked in the preview. */
  const onToggleTask = (line: number, checked: boolean) => {
    const next = setTaskChecked(content, line, checked);
    if (next !== null && next !== content) onContent(next);
  };

  /** Stores picked, pasted or dropped images and puts them at the cursor. */
  async function addImages(files: File[]) {
    if (files.length === 0) return;
    setAddingImages(true);
    try {
      const images: { name: string; image: PreparedImage }[] = [];
      const problems = new Set<string>();
      for (const file of files) {
        try {
          images.push({ name: file.name, image: await prepareImage(file) });
        } catch (err) {
          problems.add(err instanceof ImageError ? err.message : "That image could not be added.");
        }
      }
      for (const problem of problems) notify(problem, { tone: "error" });
      if (images.length === 0) return;

      const text = (await addAttachments(db, images)).map((a) => attachmentMarkdown(a.id, a.name)).join("\n\n");
      if (!mounted.current) {
        // The person moved on to another note while the image was processed.
        const saved = await db.notes.get(note.id);
        if (saved) await saveNoteText(db, note.id, saved, { title: saved.title, content: `${saved.content}\n\n${text}`.trimStart() });
        return;
      }
      const latest = lastPending.current;
      const el = textarea.current;
      const start = el?.selectionStart ?? latest.content.length;
      const end = el?.selectionEnd ?? start;
      const next = { ...latest, content: latest.content.slice(0, start) + text + latest.content.slice(end) };
      setContent(next.content);
      scheduleSave(next);
      requestAnimationFrame(() => {
        // Do not pull focus out of the title or tag field.
        if (!el || document.activeElement instanceof HTMLInputElement) return;
        el.focus();
        el.setSelectionRange(start + text.length, start + text.length);
      });
    } catch {
      notify("The image could not be saved on this device.", { tone: "error" });
    } finally {
      setAddingImages(false);
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    // Office apps add a picture of copied text; the text is what was meant.
    if (files.length === 0 || e.clipboardData.types.includes("text/plain")) return;
    e.preventDefault();
    void addImages(files);
  }

  function onDrop(e: DragEvent<HTMLTextAreaElement>) {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault(); // otherwise the browser leaves the app to open the file
    void addImages([...e.dataTransfer.files]);
  }

  function setModePersist(m: Mode) {
    setMode(m);
    localStorage.setItem("nook:editor-mode", m);
  }

  /** Wraps the selection (or inserts a placeholder) with Markdown syntax. */
  function wrap(before: string, after = before, placeholder = "text") {
    const el = textarea.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const selected = content.slice(s, e) || placeholder;
    const next = content.slice(0, s) + before + selected + after + content.slice(e);
    onContent(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + before.length, s + before.length + selected.length);
    });
  }

  /** Adds a prefix to every selected line (lists, quotes, headings). */
  function prefixLines(prefix: string | ((i: number) => string)) {
    const el = textarea.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const lineStart = content.lastIndexOf("\n", s - 1) + 1;
    const block = content.slice(lineStart, e);
    const lines = block.split("\n");
    const out = lines.map((l, i) => (typeof prefix === "function" ? prefix(i) : prefix) + l).join("\n");
    onContent(content.slice(0, lineStart) + out + content.slice(e));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(lineStart, lineStart + out.length);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    const action = editorShortcut(e);
    if (action === "bold") {
      e.preventDefault();
      wrap("**");
    } else if (action === "italic") {
      e.preventDefault();
      wrap("_");
    } else if (action === "indent") {
      e.preventDefault();
      wrap("  ", "", "");
    } else if (action === "continueList") {
      // Continue lists on Enter.
      const el = e.currentTarget;
      const s = el.selectionStart;
      const lineStart = content.lastIndexOf("\n", s - 1) + 1;
      const line = content.slice(lineStart, s);
      const m = line.match(/^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)\. )/);
      if (!m) return;
      e.preventDefault();
      if (line.trim() === m[2].trim()) {
        // Empty list item: end the list.
        const next = content.slice(0, lineStart) + content.slice(s);
        onContent(next);
        requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
        return;
      }
      const marker = m[3] ? `${Number(m[3]) + 1}. ` : m[2].replace(/\[[xX]\]/, "[ ]");
      const insert = `\n${m[1]}${marker}`;
      onContent(content.slice(0, s) + insert + content.slice(el.selectionEnd));
      requestAnimationFrame(() => el.setSelectionRange(s + insert.length, s + insert.length));
    }
  }

  const tags = data.tagsByNote.get(note.id) ?? [];
  const titleToId = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of data.notes) {
      if (n.deletedAt === null) map.set(displayTitle(n.title, n.content).toLowerCase(), n.id);
    }
    return map;
  }, [data.notes]);
  const resolveWiki = (t: string) => {
    const id = titleToId.get(t.toLowerCase());
    return id ? `/app/notes?id=${id}` : null;
  };
  const myTitle = displayTitle(title, content).toLowerCase();
  const backlinks = useMemo(
    () =>
      data.notes.filter(
        (n) =>
          n.id !== note.id &&
          n.deletedAt === null &&
          wikiLinks(n.content).some((l) => l.toLowerCase() === myTitle),
      ),
    [data.notes, note.id, myTitle],
  );
  const cards = useLiveQuery(
    () => db.cards.where("noteId").equals(note.id).filter((c) => c.deletedAt === null).toArray(),
    [db, note.id],
  );
  const cardCount = cards?.length ?? 0;
  const now = useNow();
  const toStudy = useMemo(() => noteQueue(cards ?? [], note.id, now).cards.length, [cards, note.id, now]);
  const inTrash = note.deletedAt !== null;
  const words = wordCount(content);

  /** Downloads the note as .md, or as a zip when it has images to go with it. */
  async function exportMarkdown() {
    const images = await imagesFor(db, [content]);
    const zip = images.size > 0;
    const tagNames = tags.flatMap((id) => data.tagById.get(id)?.name ?? []);
    const blob = zip
      ? new Blob(
          [
            notesToMarkdownZip(
              [{ ...note, title, content, notebookId: null, deletedAt: null }],
              [],
              new Map([[note.id, tagNames]]),
              images,
            ) as BlobPart,
          ],
          { type: "application/zip" },
        )
      : new Blob([content], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${safeFileName(displayTitle(title, content))}.${zip ? "zip" : "md"}`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const actions = [
    { label: "Make flashcards", icon: Brain, run: () => setCardsOpen(true) },
    {
      label: note.pinned ? "Unpin" : "Pin",
      icon: note.pinned ? PinOff : Pin,
      run: () => void update(db, "notes", note.id, { pinned: !note.pinned }),
    },
    {
      label: note.archived ? "Unarchive" : "Archive",
      icon: note.archived ? ArchiveRestore : Archive,
      run: async () => {
        await update(db, "notes", note.id, { archived: !note.archived });
        notify(note.archived ? "Moved out of the archive." : "Archived.");
      },
    },
    { label: "Download as Markdown", icon: Download, run: () => void exportMarkdown() },
    ...(inTrash
      ? []
      : [
          { label: "Version history", icon: History, run: () => setHistoryOpen(true) },
          {
            label: "Move to trash",
            icon: Trash2,
            run: async () => {
              await deleteNote(db, note.id);
              notify("Moved to trash.", { action: { label: "Undo", run: () => void restoreNote(db, note.id) } });
              onBack();
            },
          },
        ]),
  ];

  function runTool(id: ToolId) {
    switch (id) {
      case "bold": return wrap("**");
      case "italic": return wrap("_");
      case "heading": return prefixLines("## ");
      case "bullets": return prefixLines("- ");
      case "numbers": return prefixLines((i) => `${i + 1}. `);
      case "checklist": return prefixLines("- [ ] ");
      case "quote": return prefixLines("> ");
      case "code": return wrap("`");
      case "link": return wrap("[", "](https://)", "link text");
    }
  }

  return (
    <div ref={root} tabIndex={-1} className="flex h-full min-h-0 flex-col outline-none">
      {inTrash && (
        <div className="flex items-center justify-between gap-3 border-b border-border bg-danger-soft px-4 py-2 text-sm text-danger">
          This note is in the trash.
          <div className="flex gap-2">
            <Button size="sm" onClick={() => {
                root.current?.focus(); // this button goes away
                void restoreNote(db, note.id);
              }}
            >
              <RotateCcw size={14} /> Restore
            </Button>
          </div>
        </div>
      )}
      <div className="flex items-center gap-1 border-b border-border px-3 py-2">
        <IconButton label="Back to list" onClick={onBack} className="lg:hidden">
          <ArrowLeft size={18} />
        </IconButton>
        <select
          aria-label="Notebook"
          value={note.notebookId ?? ""}
          onChange={(e) => void update(db, "notes", note.id, { notebookId: e.target.value || null })}
          className="h-8 min-w-0 max-w-[10rem] truncate rounded-lg border border-transparent bg-transparent px-2 text-sm text-muted hover:border-border"
        >
          <option value="">Unfiled</option>
          {data.notebooks.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
        </select>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <div className="mr-1 hidden rounded-lg border border-border p-0.5 sm:flex" role="group" aria-label="Editor mode">
            {([
              ["write", PenLine, "Write"],
              ["split", Columns2, "Split"],
              ["preview", Eye, "Preview"],
            ] as const).map(([m, Icon, label]) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                title={label}
                onClick={() => setModePersist(m)}
                className={cn("rounded-md p-1.5", mode === m ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}
              >
                <Icon size={15} />
              </button>
            ))}
          </div>
          <Button variant="ghost" size="sm" className="sm:hidden" onClick={() => setModePersist(mode === "preview" ? "write" : "preview")}>
            {mode === "preview" ? "Edit" : "Preview"}
          </Button>
          {/* Icons with tooltips where there is a mouse and room; a menu with names on a phone. */}
          <div className="hidden items-center gap-0.5 md:flex">
            {actions.map(({ label, icon: Icon, run }) => (
              <IconButton key={label} label={label} onClick={run}>
                <Icon size={16} />
              </IconButton>
            ))}
          </div>
          <Button variant="ghost" size="sm" aria-label="More actions" className="md:hidden" onClick={() => setMenuOpen(true)}>
            <Ellipsis size={16} /> More
          </Button>
          {!inTrash && (
            <Button variant="primary" size="sm" className="ml-1" onClick={() => void saveAndClose()}>
              Save
            </Button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn("mx-auto px-5 py-6 sm:px-8", mode === "split" ? "max-w-none" : "max-w-3xl")}>
          <input
            value={title}
            onChange={(e) => onTitle(e.target.value)}
            placeholder="Title"
            aria-label="Title"
            maxLength={500}
            className="w-full bg-transparent font-serif text-3xl font-medium tracking-tight outline-none placeholder:text-muted"
          />
          <TagEditor
            noteId={note.id}
            tagIds={tags}
            data={data}
          />

          {mode !== "preview" && (
            <div className="sticky top-0 z-10 -mx-2 mt-4 flex flex-wrap gap-0.5 bg-bg/95 px-1 py-1 backdrop-blur">
              {TOOLBAR.map((tool) => {
                const { id, label, icon: Icon } = tool;
                const shortcut: ShortcutId | undefined = "shortcut" in tool ? tool.shortcut : undefined;
                return (
                <IconButton
                  key={id}
                  label={shortcut ? `${label} (${shortcutLabel(shortcut, mac)})` : label}
                  onClick={() => runTool(id)}
                >
                  <Icon size={15} />
                </IconButton>
                );
              })}
              <IconButton
                label={addingImages ? "Adding image" : "Add image"}
                onClick={() => imageInput.current?.click()}
                disabled={addingImages}
              >
                {addingImages ? <Spinner /> : <ImagePlus size={15} />}
              </IconButton>
              <input
                ref={imageInput}
                type="file"
                multiple
                accept={IMAGE_TYPES.join(",")}
                className="hidden"
                aria-label="Images to add"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  void addImages(files);
                }}
              />
            </div>
          )}

          {mode === "write" && <NoteImages content={content} onOpen={() => setModePersist("preview")} />}

          <div className={cn("mt-2", mode === "split" && "grid gap-6 lg:grid-cols-2")}>
            {mode !== "preview" && (
              <textarea
                ref={textarea}
                value={content}
                onChange={(e) => onContent(e.target.value)}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes("Files")) e.preventDefault();
                }}
                onDrop={onDrop}
                placeholder={"Start writing… Markdown works here.\n\nTip: write `Question :: Answer` to turn a line into a flashcard, and [[Note title]] to link notes. Paste or drop images to add them."}
                aria-label="Note content"
                spellCheck
                className="min-h-[60vh] w-full resize-none bg-transparent font-mono text-[14.5px] leading-7 outline-none placeholder:text-muted"
                style={{ fieldSizing: "content" } as React.CSSProperties}
              />
            )}
            {mode !== "write" && (
              <div className={cn(mode === "split" && "border-border lg:border-l lg:pl-6")}>
                {content.trim() ? (
                  <Markdown source={content} resolveWiki={resolveWiki} onToggleTask={onToggleTask} />
                ) : (
                  <p className="text-sm text-muted">Nothing to preview yet.</p>
                )}
              </div>
            )}
          </div>

          {backlinks.length > 0 && (
            <section className="mt-10 border-t border-border pt-4">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Linked from</h2>
              <ul className="flex flex-wrap gap-2">
                {backlinks.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      onClick={() => onOpenNote(b.id)}
                      className="rounded-lg border border-border px-2.5 py-1 text-sm hover:bg-surface-2"
                    >
                      {displayTitle(b.title, b.content)}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 whitespace-nowrap border-t border-border px-4 py-1.5 text-xs text-muted">
        <span>{words} word{words === 1 ? "" : "s"}</span>
        {cardCount > 0 && <span>{cardCount} flashcard{cardCount === 1 ? "" : "s"}</span>}
        {toStudy > 0 && (
          <Link href={`/app/study/review?note=${note.id}`} className="font-medium text-accent hover:underline">
            Study {toStudy} card{toStudy === 1 ? "" : "s"}
          </Link>
        )}
        <span className="ml-auto">Edited {relativeTime(note.updatedAt)}</span>
      </div>

      {/* Before the dialogs it opens, so that it has given focus back by then. */}
      <Modal open={menuOpen} onClose={() => setMenuOpen(false)} title="Note actions">
        <ul className="-mx-2">
          {actions.map(({ label, icon: Icon, run }) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void run();
                }}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left text-sm hover:bg-surface-2"
              >
                <Icon size={18} className="shrink-0 text-muted" /> {label}
              </button>
            </li>
          ))}
        </ul>
      </Modal>
      <VersionHistory
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        noteId={note.id}
        text={{ title, content }}
        onSave={saveNow}
      />
      <MakeCardsDialog open={cardsOpen} onClose={() => setCardsOpen(false)} note={{ ...note, title, content }} onSave={saveNow} />
    </div>
  );
}

function TagEditor({ noteId, tagIds, data }: { noteId: string; tagIds: string[]; data: NotesData }) {
  const db = useDb();
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const current = tagIds.map((id) => data.tagById.get(id)).filter((t) => t !== undefined);
  const suggestions = data.tags.filter(
    (t) => !tagIds.includes(t.id) && t.name.toLowerCase().includes(value.trim().toLowerCase().replace(/^#/, "")),
  );

  async function add(name: string) {
    const clean = name.trim().replace(/^#/, "");
    if (!clean) return;
    const tag = await ensureTag(db, clean);
    await setNoteTags(db, noteId, [...new Set([...tagIds, tag.id])]);
    setValue("");
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      {current.map((t) => (
        <span key={t.id} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted">
          <TagDot color={t.color} />
          {t.name}
          <button
            type="button"
            aria-label={`Remove tag ${t.name}`}
            onClick={(e) => {
              // Used with the keyboard: stay in the tags instead of losing focus with the button.
              if (e.detail === 0) input.current?.focus();
              void setNoteTags(db, noteId, tagIds.filter((x) => x !== t.id));
            }}
            className="hover:text-fg"
          >
            <X size={12} />
          </button>
        </span>
      ))}
      <div className="relative">
        <input
          ref={input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              void add(value);
            } else if (e.key === "Backspace" && !value && tagIds.length) {
              void setNoteTags(db, noteId, tagIds.slice(0, -1));
            }
          }}
          placeholder={current.length ? "Add tag" : "+ Add tags"}
          aria-label="Add tag"
          className="h-6 w-28 bg-transparent text-xs outline-none placeholder:text-muted"
        />
        {open && (suggestions.length > 0 || value.trim()) && (
          <ul aria-label="Tag suggestions" className="absolute left-0 top-7 z-20 max-h-48 w-48 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-lg">
            {suggestions.slice(0, 8).map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void add(t.name)}
                  className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-surface-2"
                >
                  <TagDot color={t.color} /> {t.name}
                </button>
              </li>
            ))}
            {value.trim() && !data.tags.some((t) => t.name.toLowerCase() === value.trim().toLowerCase().replace(/^#/, "")) && (
              <li>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void add(value)}
                  className="w-full rounded px-2 py-1 text-left text-xs text-accent hover:bg-surface-2"
                >
                  Create “{value.trim().replace(/^#/, "")}”
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}

function MakeCardsDialog({
  open,
  onClose,
  note,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  note: Note;
  onSave: () => Promise<void>;
}) {
  const db = useDb();
  const notify = useToast();
  const decks = useLiveQuery(() => listDecks(db), [db], []);
  const [deckId, setDeckId] = useState<string>("");
  const found = useMemo(() => (open ? extractCards(note.content) : []), [open, note.content]);
  // The chosen one may have been deleted on another device since.
  const chosenDeck = (decks.find((d) => d.id === deckId) ?? decks[0])?.id ?? "";

  async function run() {
    let target = chosenDeck;
    if (!target) target = (await createDeck(db, displayTitle(note.title, note.content))).id;
    // Make sure the latest text is saved before extracting.
    await onSave();
    const added = await generateCardsFromNote(db, note, target);
    notify(added ? `Added ${added} flashcard${added === 1 ? "" : "s"}.` : "These cards already exist.");
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Make flashcards from this note"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={found.length === 0} onClick={() => void run()}>
            Add {found.length || ""} card{found.length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      {found.length === 0 ? (
        <div className="space-y-3 text-sm text-muted">
          <p>No flashcards found in this note yet. Write them in any of these formats:</p>
          <pre className="rounded-lg bg-surface-2 p-3 font-mono text-xs text-fg">
            {"Capital of Kenya :: Nairobi\n\nQ: What is a closure?\nA: A function bundled with\n   its surrounding state.\n\nThe {{c1::mitochondria}} is the {{c2::powerhouse}} of the cell."}
          </pre>
        </div>
      ) : (
        <div className="space-y-4">
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">Deck</span>
            <select
              value={chosenDeck}
              onChange={(e) => setDeckId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm"
            >
              {decks.length === 0 && <option value="">New deck: {displayTitle(note.title, note.content)}</option>}
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {found.map((c, i) => (
              <li key={i} className="grid grid-cols-2 gap-3 px-3 py-2">
                <span className="font-medium">{c.front}</span>
                <span className="whitespace-pre-line text-muted">{c.back}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">Cards already made from this note are skipped.</p>
        </div>
      )}
    </Modal>
  );
}
