import { strToU8, zipSync } from "fflate";
import { z } from "zod";
import { EXPORT_FOLDER, exportFileNames, linkExportedImages, type ExportImage } from "../attachments/store";
import type { NookDB } from "../local/db";
import { save } from "../local/repo";
import { incomingWins } from "../sync/merge";
import { collectionSchemas } from "../sync/schemas";
import { COLLECTIONS, type AnyRecord, type CollectionName, type Note, type Notebook } from "../model";
import { displayTitle, safeFileName } from "../text";

export const BACKUP_FORMAT = "nook-backup";
export const BACKUP_VERSION = 1;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  data: { [K in CollectionName]: AnyRecord[] };
  /** Image bytes as base64, by attachment id. */
  files?: Record<string, string>;
}

const backupSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.number().int().min(1).max(BACKUP_VERSION),
  exportedAt: z.string(),
  // Records and files are checked one by one, so a damaged one does not cost the rest.
  data: z.record(z.string(), z.array(z.unknown())),
  files: z.record(z.string(), z.unknown()).optional(),
});

const base64 = z.base64();

/** A backup read from a file, with the number of items in it that were damaged and left out. */
export type ParsedBackup = Backup & { damaged: number };

/**
 * Checks one record, or returns null if it is damaged. One that is only longer
 * than the server accepts is fine: it was on the device when the backup was
 * made, and stays on the device again.
 */
function parseRecord(name: CollectionName, raw: unknown): AnyRecord | null {
  const parsed = collectionSchemas[name].safeParse(raw);
  if (parsed.success) return parsed.data as AnyRecord;
  const onlyTooLong = parsed.error.issues.every(
    (issue) => issue.code === "too_big" && (issue.origin === "string" || issue.origin === "array"),
  );
  return onlyTooLong ? (raw as AnyRecord) : null;
}

/** Everything in the local database, including images and soft-deleted records. */
export async function createBackup(db: NookDB, now = new Date()): Promise<Backup> {
  const data = {} as Backup["data"];
  for (const name of COLLECTIONS) data[name] = await db.coll(name).toArray();
  const files: Record<string, string> = {};
  await db.files.each((f) => {
    files[f.id] = toBase64(new Uint8Array(f.data));
  });
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), data, files };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In chunks: a spread of a whole image would overflow the call stack.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(text: string): ArrayBuffer {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
}

export class BackupError extends Error {}

export function parseBackup(json: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new BackupError("This file is not valid JSON.");
  }
  const parsed = backupSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BackupError("This file is not a Nook backup, or it is from a newer version of Nook.");
  }
  const data = {} as Backup["data"];
  const files: Record<string, string> = {};
  let read = 0;
  let damaged = 0;
  for (const name of COLLECTIONS) {
    const raw = parsed.data.data[name] ?? [];
    data[name] = raw.flatMap((r) => parseRecord(name, r) ?? []);
    read += data[name].length;
    damaged += raw.length - data[name].length;
  }
  for (const [id, raw] of Object.entries(parsed.data.files ?? {})) {
    const file = base64.safeParse(raw);
    if (file.success) files[id] = file.data;
    else damaged++;
  }
  if (read === 0 && damaged > 0) throw new BackupError("Nothing in this backup could be read. The file may be damaged.");
  return { ...parsed.data, data, files, damaged };
}

export interface RestoreSummary {
  added: number;
  updated: number;
  skipped: number;
}

/**
 * Restores a backup by merging it into the current data: records missing
 * locally are added, and records newer in the backup replace older local
 * ones. Nothing newer is overwritten, so restoring is always safe. Restored
 * records are queued to sync with the dates they had, so the same goes for
 * newer copies on the server that this device has not received yet.
 * All or nothing: if storing fails halfway, no part of the backup is kept.
 */
export async function restoreBackup(db: NookDB, backup: Backup): Promise<RestoreSummary> {
  const tables = COLLECTIONS.map((name) => db.coll(name));
  return db.transaction("rw", [...tables, db.files, db.outbox], () => mergeBackup(db, backup));
}

async function mergeBackup(db: NookDB, backup: Backup): Promise<RestoreSummary> {
  const summary: RestoreSummary = { added: 0, updated: 0, skipped: 0 };
  for (const name of COLLECTIONS) {
    const incoming = backup.data[name] ?? [];
    if (incoming.length === 0) continue;
    const existing = await db.coll(name).bulkGet(incoming.map((r) => r.id));
    const toSave: AnyRecord[] = [];
    incoming.forEach((record, i) => {
      const current = existing[i];
      if (!current) summary.added++;
      else if (incomingWins(current, record) && current.updatedAt !== record.updatedAt) summary.updated++;
      else {
        summary.skipped++;
        return;
      }
      toSave.push(record);
    });
    if (toSave.length > 0) await save(db, name, toSave as never, { keepDates: true });
  }
  await restoreFiles(db, backup.files ?? {});
  return summary;
}

/** Adds the images this device lacks, for attachments that exist after the merge. */
async function restoreFiles(db: NookDB, files: Record<string, string>): Promise<void> {
  const ids = Object.keys(files);
  const [records, held] = await Promise.all([db.attachments.bulkGet(ids), db.files.bulkGet(ids)]);
  const missing = ids.filter((_, i) => records[i]?.deletedAt === null && !held[i]);
  await db.files.bulkPut(missing.map((id) => ({ id, data: fromBase64(files[id]), uploaded: 0 as const })));
}

/** Folder path for a notebook, following parents ("Work/Projects"). */
export function notebookPath(id: string | null, notebooks: Map<string, Notebook>): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  let current = id ? notebooks.get(id) : undefined;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(safeFileName(current.name));
    current = current.parentId ? notebooks.get(current.parentId) : undefined;
  }
  return path;
}

/**
 * Exports live notes as Markdown files in a zip, one folder per notebook,
 * with tags and dates as YAML front matter so other tools can read them.
 * Images go into a top-level "attachments" folder, linked by relative path.
 */
export function notesToMarkdownZip(
  notes: Note[],
  notebooks: Notebook[],
  tagsByNote: Map<string, string[]>,
  images: Map<string, ExportImage> = new Map(),
): Uint8Array {
  const byId = new Map(notebooks.filter((n) => n.deletedAt === null).map((n) => [n.id, n]));
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  const imageNames = exportFileNames(images);
  for (const [id, image] of images) files[`${EXPORT_FOLDER}/${imageNames.get(id)}`] = image.data;

  for (const note of notes) {
    if (note.deletedAt !== null) continue;
    const folder = notebookPath(note.notebookId, byId);
    const base = safeFileName(displayTitle(note.title, note.content));
    let name = [...folder, `${base}.md`].join("/");
    for (let i = 2; used.has(name.toLowerCase()); i++) {
      name = [...folder, `${base} (${i}).md`].join("/");
    }
    used.add(name.toLowerCase());

    const tags = tagsByNote.get(note.id) ?? [];
    const front = [
      "---",
      `title: ${JSON.stringify(displayTitle(note.title, note.content))}`,
      `created: ${new Date(note.createdAt).toISOString()}`,
      `updated: ${new Date(note.updatedAt).toISOString()}`,
      ...(tags.length ? [`tags: [${tags.map((t) => JSON.stringify(t)).join(", ")}]`] : []),
      "---",
      "",
    ].join("\n");
    files[name] = strToU8(front + linkExportedImages(note.content, imageNames, folder.length));
  }

  return zipSync(files, { level: 6 });
}
