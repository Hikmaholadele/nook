import { unzipSync } from "fflate";
import { saveNoteText } from "../actions";
import { MAX_ACCOUNT_IMAGE_BYTES, type PreparedImage } from "../attachments/image";
import { addAttachments } from "../attachments/store";
import type { NookDB } from "../local/db";
import { live, save } from "../local/repo";
import { noteTagId, syncFields, type Note, type NoteTag, type Notebook, type Tag } from "../model";
import { asTree } from "../notebook-move";
import {
  ImageIndex,
  MAX_SOURCE_IMAGE_BYTES,
  hasImageExtension,
  imageRefs,
  prepareImages,
  refKey,
  replaceImageRefs,
  type ImportImage,
} from "./images";

/**
 * Markdown import. Reads .md files (loose, from a picked folder, or inside a
 * zip such as Nook's own Markdown export), turns folders into notebooks and
 * YAML front matter into titles, tags and creation dates. Images the notes
 * refer to by path are stored as attachments (see images.ts).
 */

export const NOTE_EXTENSIONS = [".md", ".markdown", ".mdown", ".txt"] as const;
/** Largest single note accepted, matching the server's content limit. */
export const MAX_NOTE_BYTES = 1_000_000;
/** Most notes accepted in one import. */
export const MAX_IMPORT_FILES = 5_000;
/** Most uncompressed bytes read out of zip files in one import. */
export const MAX_IMPORT_BYTES = 100_000_000;

const TITLE_MAX = 500;
const NOTEBOOK_NAME_MAX = 200;
const TAG_MAX = 64;

export interface ImportSource {
  /** Path relative to what the person picked, e.g. "Vault/Work/plan.md". */
  path: string;
  /**
   * File contents, or null for a file that was not read because it cannot be
   * imported. Images are given unread, as only those in use are needed.
   */
  data: Uint8Array | string | Blob | null;
}

export interface ParsedNote {
  /** Notebook path from the outermost folder inwards. */
  folders: string[];
  title: string;
  content: string;
  tags: string[];
  createdAt: number | null;
  /** Image files the content refers to, by {@link refKey}. */
  images?: Map<string, ImportImage>;
}

export interface ImportSummary {
  notes: number;
  notebooks: number;
  tags: number;
  /** Notes identical to one already in the same notebook. */
  duplicates: number;
  /** Files that were not Markdown or an image in use, were too large, or went over the limits. */
  skipped: number;
  /** Notes imported before without their images, which have them now. */
  completed: number;
  /** Images added. */
  images: number;
  /** Images that notes refer to but that were not among the files, or could not be read. */
  imagesMissing: number;
  /** Images left out because there is no storage left for them. */
  imagesOverLimit: number;
}

type FrontMatterValue = string | string[];

const lower = (s: string) => s.toLowerCase();
const hasNoteExtension = (path: string) => NOTE_EXTENSIONS.some((ext) => lower(path).endsWith(ext));
const isZip = (path: string) => lower(path).endsWith(".zip");

/** Path segments, without empty, "." or ".." parts. */
function segments(path: string): string[] {
  return path.split(/[\\/]+/).filter((s) => s !== "" && s !== "." && s !== "..");
}

/** Hidden files and folders (.obsidian, .git, .trash) and macOS zip metadata. */
function isHiddenPath(path: string): boolean {
  return segments(path).some((s) => s.startsWith(".") || s === "__MACOSX");
}

function unquote(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    try {
      const parsed: unknown = JSON.parse(v);
      if (typeof parsed === "string") return parsed;
    } catch {
      // Not valid JSON: fall through and strip the quotes.
    }
    return v.slice(1, -1);
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

/** Splits an inline YAML list body (`a, "b, c", 'd'`) on commas outside quotes. */
function splitInlineList(body: string): string[] {
  const items: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const ch of body) {
    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ",") {
      items.push(current);
      current = "";
    } else current += ch;
  }
  items.push(current);
  return items.map(unquote).filter((s) => s !== "");
}

/**
 * A line that can appear in YAML front matter: a `key:` line, a list item,
 * a comment, or an indented continuation. Used to tell front matter apart
 * from a note that merely starts with a `---` horizontal rule.
 */
function isYamlLine(line: string): boolean {
  return line.trim() === "" || /^\s/.test(line) || /^#/.test(line) || /^-(\s|$)/.test(line) || /^[^\s:#-][^:]*:(\s|$)/.test(line);
}

/**
 * Reads simple YAML front matter: `key: value`, inline lists (`[a, b]`) and
 * block lists (`- a`). Anything more elaborate is ignored rather than
 * rejected. Text without a closing `---`, or whose opening block contains
 * lines that are not YAML (a `---` rule above ordinary prose), is treated as
 * plain Markdown so nothing is dropped.
 */
export function parseFrontMatter(text: string): { data: Record<string, FrontMatterValue>; body: string } {
  const match = /^---[ \t]*\n([\s\S]*?\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!match || !(match[1] ?? "").split("\n").every(isYamlLine)) return { data: {}, body: text };
  const data: Record<string, FrontMatterValue> = {};
  let listKey: string | null = null;
  for (const line of (match[1] ?? "").split("\n")) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) {
      const list = data[listKey];
      const value = unquote(item[1]);
      if (Array.isArray(list) && value) list.push(value);
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!pair) {
      if (line.trim() && !/^\s/.test(line)) listKey = null;
      continue;
    }
    const key = lower(pair[1]);
    const raw = pair[2].trim();
    if (raw === "") {
      data[key] = [];
      listKey = key;
    } else if (raw.startsWith("[") && raw.endsWith("]")) {
      data[key] = splitInlineList(raw.slice(1, -1));
      listKey = null;
    } else {
      data[key] = unquote(raw);
      listKey = null;
    }
  }
  return { data, body: text.slice(match[0].length) };
}

function first(value: FrontMatterValue | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function cleanTag(raw: string): string {
  return raw.trim().replace(/^#/, "").trim().slice(0, TAG_MAX);
}

function readTags(value: FrontMatterValue | undefined): string[] {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : value.split(/[,\s]+/);
  const out = new Map<string, string>();
  for (const raw of list) {
    const tag = cleanTag(raw);
    if (tag && !out.has(lower(tag))) out.set(lower(tag), tag);
  }
  return [...out.values()];
}

function readDate(value: FrontMatterValue | undefined, now: number): number | null {
  const raw = first(value);
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) && ms > 0 && ms <= now ? ms : null;
}

function stem(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return (dot > 0 ? fileName.slice(0, dot) : fileName).trim();
}

/** Turns one Markdown file into a note, or null if the path is not a note. */
export function parseMarkdownFile(path: string, text: string, now = Date.now()): ParsedNote | null {
  const parts = segments(path);
  const fileName = parts.pop();
  if (!fileName || !hasNoteExtension(fileName) || isHiddenPath(path)) return null;

  const normalised = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const { data, body } = parseFrontMatter(normalised);
  const title = (first(data.title)?.trim() || stem(fileName) || "Untitled").slice(0, TITLE_MAX);
  return {
    folders: parts.map((p) => p.trim().slice(0, NOTEBOOK_NAME_MAX)).filter(Boolean),
    title,
    content: body,
    tags: readTags(data.tags ?? data.tag),
    createdAt: readDate(data.created ?? data.date, now),
  };
}

const decoder = new TextDecoder("utf-8");
const toText = (data: Uint8Array | string) => (typeof data === "string" ? data : decoder.decode(data));
const byteLength = (data: Uint8Array | string) => (typeof data === "string" ? new TextEncoder().encode(data).length : data.length);

/**
 * Expands zips and parses every Markdown file. Files that are not notes,
 * notes over {@link MAX_NOTE_BYTES}, and anything past the import limits are
 * counted as skipped instead of failing the whole import. Notes come with
 * the image files they refer to. Those in a zip belong to the notes in that
 * zip, all others to the notes picked with them.
 */
export function parseImportSources(sources: ImportSource[], now = Date.now()): { notes: ParsedNote[]; skipped: number } {
  const notes: ParsedNote[] = [];
  let skipped = 0;
  let zipBytes = 0;
  const looseNotes: PlacedNote[] = [];
  const looseImages = new ImageIndex<ImportImage>(!sources.some((s) => /[\\/]/.test(s.path)));
  let looseImageCount = 0;

  const add = (path: string, data: Uint8Array | string | null, placed: PlacedNote[]) => {
    if (data === null || notes.length >= MAX_IMPORT_FILES || byteLength(data) > MAX_NOTE_BYTES) {
      skipped++;
      return;
    }
    const note = parseMarkdownFile(path, toText(data), now);
    if (note) {
      notes.push(note);
      placed.push({ path, note });
    } else skipped++;
  };

  for (const source of sources) {
    if (isHiddenPath(source.path)) continue;
    if (source.data instanceof Blob) {
      looseImages.add(source.path, { name: fileName(source.path), data: source.data });
      looseImageCount++;
      continue;
    }
    if (!isZip(source.path)) {
      add(source.path, source.data, looseNotes);
      continue;
    }
    if (source.data === null || typeof source.data === "string") {
      skipped++;
      continue;
    }
    let entries: Record<string, Uint8Array>;
    const zipImages = new ImageIndex<string>();
    let zipImageCount = 0;
    try {
      entries = unzipSync(source.data, {
        // Decide from the zip's directory, before anything is inflated.
        filter: (file) => {
          if (file.name.endsWith("/") || isHiddenPath(file.name)) return false;
          if (hasImageExtension(file.name) && file.originalSize <= MAX_SOURCE_IMAGE_BYTES) {
            zipImages.add(file.name, file.name);
            zipImageCount++;
            return false;
          }
          const ok =
            hasNoteExtension(file.name) &&
            file.originalSize <= MAX_NOTE_BYTES &&
            zipBytes + file.originalSize <= MAX_IMPORT_BYTES;
          if (ok) zipBytes += file.originalSize;
          else skipped++;
          return ok;
        },
      });
    } catch {
      skipped++;
      continue;
    }
    const placed: PlacedNote[] = [];
    for (const [name, data] of Object.entries(entries)) add(name, data, placed);

    // Now that the notes are known, take out only the images they use.
    const wanted = attachImages(placed, zipImages);
    const images = readZipImages(source.data, new Set(wanted.flatMap((w) => [...w.files.values()])), (size) => {
      if (zipBytes + size > MAX_IMPORT_BYTES) return false;
      zipBytes += size;
      return true;
    });
    for (const { note, files } of wanted) {
      note.images = new Map([...files].flatMap(([key, name]) => (images.has(name) ? [[key, images.get(name)!]] : [])));
    }
    skipped += zipImageCount - new Set(wanted.flatMap((w) => [...w.files.values()])).size;
  }

  const wanted = attachImages(looseNotes, looseImages);
  for (const { note, files } of wanted) note.images = files;
  skipped += looseImageCount - new Set(wanted.flatMap((w) => [...w.files.values()])).size;
  return { notes, skipped };
}

interface PlacedNote {
  path: string;
  note: ParsedNote;
}

const fileName = (path: string) => segments(path).pop() ?? path;

/** The files each note's images refer to, for the notes that have any. */
function attachImages<T>(placed: PlacedNote[], index: ImageIndex<T>): { note: ParsedNote; files: Map<string, T> }[] {
  return placed.flatMap(({ path, note }) => {
    const files = new Map<string, T>();
    for (const ref of imageRefs(note.content)) {
      const file = index.find(path, ref);
      if (file) files.set(refKey(ref), file);
    }
    return files.size > 0 ? [{ note, files }] : [];
  });
}

/** Reads the named images from a zip, as far as `accept` allows their sizes. */
function readZipImages(zip: Uint8Array, names: Set<string>, accept: (size: number) => boolean): Map<string, ImportImage> {
  if (names.size === 0) return new Map();
  try {
    const entries = unzipSync(zip, { filter: (file) => names.has(file.name) && accept(file.originalSize) });
    return new Map(
      Object.entries(entries).map(([name, data]) => [
        name,
        { name: fileName(name), data: new Blob([data as Uint8Array<ArrayBuffer>]) },
      ]),
    );
  } catch {
    // A damaged image: the notes are still worth having.
    return new Map();
  }
}

const notebookKey = (parentId: string | null, name: string) => `${parentId ?? ""}\u0000${lower(name.trim())}`;
const noteKey = (notebookId: string | null, title: string, content: string) => `${notebookId ?? ""}\u0000${title}\u0000${content}`;

/**
 * Saves parsed notes. Folders reuse existing notebooks with the same name
 * (case-insensitive) under the same parent, tags reuse existing tags, and a
 * note identical to one already in its notebook is skipped, so importing
 * the same files twice does not duplicate them. If such a note was imported
 * without its images, it gets them. Everything is queued to sync.
 */
export async function importNotes(
  db: NookDB,
  parsed: ParsedNote[],
  options: {
    skipped?: number;
    now?: number;
    /** Makes an image fit for storing. Only the browser can, so tests bring their own. */
    prepareImage?: (file: Blob) => Promise<PreparedImage>;
    imageLimit?: number;
  } = {},
): Promise<ImportSummary> {
  const now = options.now ?? Date.now();
  const summary: ImportSummary = {
    notes: 0,
    notebooks: 0,
    tags: 0,
    duplicates: 0,
    skipped: options.skipped ?? 0,
    completed: 0,
    images: 0,
    imagesMissing: 0,
    imagesOverLimit: 0,
  };
  if (parsed.length === 0) return summary;

  // Before looking at what exists, as this can take a while.
  const prepared = await prepareImages(
    db,
    parsed.flatMap((n) => [...(n.images?.values() ?? [])]),
    options.imageLimit ?? MAX_ACCOUNT_IMAGE_BYTES,
    options.prepareImage,
  );
  const unsaved = new Map([...prepared.values()].flatMap((p) => (p.status === "new" ? [[p.id, p] as const] : [])));
  const usedImages = new Set<string>();

  /** The note's text with its images stored, and what to report once it is saved. */
  const withImages = (item: ParsedNote) => {
    const ids: string[] = [];
    const missing = new Set<string>();
    const overLimit = new Set<string>();
    const content = replaceImageRefs(item.content, (ref) => {
      const key = refKey(ref);
      const file = item.images?.get(key);
      const result = file && prepared.get(file);
      if (result?.status === "stored" || result?.status === "new") {
        ids.push(result.id);
        return result.id;
      }
      (result?.status === "full" ? overLimit : missing).add(key);
      return null;
    });
    const count = () => {
      for (const id of ids) if (unsaved.has(id)) usedImages.add(id);
      summary.imagesMissing += missing.size;
      summary.imagesOverLimit += overLimit.size;
    };
    return { content, count };
  };

  const [notebooks, existingNotes, tags] = await Promise.all([live(db, "notebooks"), live(db, "notes"), live(db, "tags")]);

  const tree = asTree(notebooks);
  const byKey = new Map(tree.map((n) => [notebookKey(n.parentId, n.name), n.id]));
  const maxOrder = new Map<string | null, number>();
  for (const n of tree) maxOrder.set(n.parentId, Math.max(maxOrder.get(n.parentId) ?? 0, n.sortOrder));
  const newNotebooks: Notebook[] = [];

  const notebookFor = (folders: string[]): string | null => {
    let parentId: string | null = null;
    for (const name of folders) {
      const key = notebookKey(parentId, name);
      let id = byKey.get(key);
      if (!id) {
        const sortOrder = (maxOrder.get(parentId) ?? 0) + 1;
        maxOrder.set(parentId, sortOrder);
        const notebook: Notebook = { ...syncFields(now), name, parentId, icon: null, sortOrder };
        newNotebooks.push(notebook);
        byKey.set(key, notebook.id);
        id = notebook.id;
      }
      parentId = id;
    }
    return parentId;
  };

  const tagByName = new Map(tags.map((t) => [lower(t.name), t]));
  const newTags: Tag[] = [];
  const tagFor = (name: string): Tag => {
    let tag = tagByName.get(lower(name));
    if (!tag) {
      tag = { ...syncFields(now), name, color: "slate" };
      newTags.push(tag);
      tagByName.set(lower(name), tag);
    }
    return tag;
  };

  const seen = new Map<string, Note | null>(existingNotes.map((n) => [noteKey(n.notebookId, n.title, n.content), n]));
  const completed: { id: string; title: string; before: string; after: string }[] = [];
  const newNotes: Note[] = [];
  const newLinks: NoteTag[] = [];

  for (const item of parsed) {
    const notebookId = notebookFor(item.folders);
    const { content, count } = withImages(item);
    const key = noteKey(notebookId, item.title, content);
    if (seen.has(key)) {
      summary.duplicates++;
      continue;
    }
    count();
    const bare = noteKey(notebookId, item.title, item.content);
    const earlier = seen.get(bare);
    seen.set(key, null);
    if (earlier) {
      seen.delete(bare);
      completed.push({ id: earlier.id, title: item.title, before: item.content, after: content });
      continue;
    }
    const note: Note = {
      ...syncFields(now),
      createdAt: item.createdAt ?? now,
      notebookId,
      title: item.title,
      content,
      pinned: false,
      archived: false,
    };
    newNotes.push(note);
    for (const name of item.tags) {
      const tag = tagFor(name);
      newLinks.push({ ...syncFields(now), id: noteTagId(note.id, tag.id), noteId: note.id, tagId: tag.id });
    }
  }

  // Parents before children, tags before links and images before notes, so a
  // sync that runs between these writes never sees a dangling reference.
  if (usedImages.size) await addAttachments(db, [...usedImages].map((id) => unsaved.get(id)!));
  if (newNotebooks.length) await save(db, "notebooks", newNotebooks);
  if (newTags.length) await save(db, "tags", newTags);
  if (newNotes.length) await save(db, "notes", newNotes);
  if (newLinks.length) await save(db, "noteTags", newLinks);

  for (const { id, title, before, after } of completed) {
    await saveNoteText(db, id, { title, content: before }, { title, content: after });
  }

  summary.notes = newNotes.length;
  summary.completed = completed.length;
  summary.images = usedImages.size;
  summary.notebooks = newNotebooks.length;
  summary.tags = newTags.length;
  return summary;
}

/** Reads picked files (or a picked folder) into import sources. Images are passed on without reading them. */
export async function readFiles(files: Iterable<File>): Promise<ImportSource[]> {
  const sources: ImportSource[] = [];
  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    if (isHiddenPath(path)) continue;
    if (hasImageExtension(path)) {
      sources.push({ path, data: file.size > MAX_SOURCE_IMAGE_BYTES ? null : file });
      continue;
    }
    const zip = isZip(path);
    // Skip what will be rejected anyway without reading it into memory.
    const tooLarge = file.size > (zip ? MAX_IMPORT_BYTES : MAX_NOTE_BYTES);
    if (tooLarge || (!zip && !hasNoteExtension(path))) {
      sources.push({ path, data: null });
      continue;
    }
    sources.push({ path, data: zip ? new Uint8Array(await file.arrayBuffer()) : await file.text() });
  }
  return sources;
}

/** Human-readable result of an import, for a toast. */
export function describeImport(s: ImportSummary): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (s.notes === 0 && s.duplicates === 0 && s.completed === 0) {
    return s.skipped > 0 ? `No Markdown notes found (${plural(s.skipped, "file")} skipped).` : "No Markdown notes found.";
  }
  let rest = s.skipped ? ` ${plural(s.skipped, "file")} skipped.` : "";
  if (s.imagesMissing) rest += ` ${plural(s.imagesMissing, "image")} could not be found or read.`;
  if (s.imagesOverLimit) rest += ` ${plural(s.imagesOverLimit, "image")} left out: image storage is full.`;
  if (s.notes === 0 && s.completed === 0) {
    return `Nothing new to import: ${plural(s.duplicates, "note")} already existed.${rest}`;
  }
  const parts = [s.notes ? `Imported ${plural(s.notes, "note")}` : `Added images to ${plural(s.completed, "earlier note")}`];
  if (s.notes && s.images) parts.push(plural(s.images, "image"));
  if (s.notebooks) parts.push(`${plural(s.notebooks, "new notebook")}`);
  if (s.tags) parts.push(`${plural(s.tags, "new tag")}`);
  let text = parts.join(", ") + ".";
  if (s.notes && s.completed) text += ` Added images to ${plural(s.completed, "earlier note")}.`;
  if (s.duplicates) text += ` ${plural(s.duplicates, "note")} already existed.`;
  return text + rest;
}
