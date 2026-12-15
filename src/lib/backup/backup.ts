import { strToU8, zipSync } from "fflate";
import { z } from "zod";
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
}

const backupSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.number().int().min(1).max(BACKUP_VERSION),
  exportedAt: z.string(),
  data: z.object(
    Object.fromEntries(
      Object.entries(collectionSchemas).map(([k, s]) => [k, z.array(s).default([])]),
    ) as { [K in CollectionName]: z.ZodDefault<z.ZodArray<(typeof collectionSchemas)[K]>> },
  ),
});

/** Everything in the local database, including soft-deleted records. */
export async function createBackup(db: NookDB, now = new Date()): Promise<Backup> {
  const data = {} as Backup["data"];
  for (const name of COLLECTIONS) data[name] = await db.coll(name).toArray();
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
}

export class BackupError extends Error {}

export function parseBackup(json: string): Backup {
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
  return parsed.data as Backup;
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
 * records are queued to sync to the server.
 */
export async function restoreBackup(db: NookDB, backup: Backup): Promise<RestoreSummary> {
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
    if (toSave.length > 0) await save(db, name, toSave as never);
  }
  return summary;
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
 */
export function notesToMarkdownZip(
  notes: Note[],
  notebooks: Notebook[],
  tagsByNote: Map<string, string[]>,
): Uint8Array {
  const byId = new Map(notebooks.filter((n) => n.deletedAt === null).map((n) => [n.id, n]));
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();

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
    files[name] = strToU8(front + note.content);
  }

  return zipSync(files, { level: 6 });
}
