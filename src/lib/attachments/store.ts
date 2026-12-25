import type { NookDB } from "../local/db";
import { live, remove, save } from "../local/repo";
import { syncFields, type Attachment } from "../model";
import { IMAGE_EXTENSIONS, type PreparedImage } from "./image";
import { altFromFileName, attachmentIds, replaceAttachmentUrls } from "./refs";
import { safeFileName } from "../text";

/** Unreferenced images are kept this long, in case the edit using them has not synced here yet. */
export const UNUSED_GRACE_MS = 24 * 60 * 60 * 1000;

/** Stores images on this device and queues them for upload. Records come back in input order, with the `id` given, if any. */
export async function addAttachments(
  db: NookDB,
  images: { id?: string; name: string; image: PreparedImage }[],
): Promise<Attachment[]> {
  const records = images.map(({ id, name, image }) => ({
    ...syncFields(),
    ...(id && { id }),
    name: name.slice(0, 200),
    type: image.type,
    size: image.data.byteLength,
    width: image.width,
    height: image.height,
  }));
  return db.transaction("rw", db.attachments, db.files, db.outbox, async () => {
    await db.files.bulkPut(records.map((r, i) => ({ id: r.id, data: images[i].image.data, uploaded: 0 as const })));
    return save(db, "attachments", records);
  });
}

/**
 * Deletes images that no note (trash included), earlier version of a note or
 * card refers to any more.
 * Recent ones are kept unless they are in `skipGrace`. Returns how many were
 * deleted.
 */
export async function removeUnusedAttachments(
  db: NookDB,
  { skipGrace = new Set<string>(), now = Date.now() }: { skipGrace?: Set<string>; now?: number } = {},
): Promise<number> {
  const attachments = await live(db, "attachments");
  if (attachments.length === 0) return 0;
  const used = new Set<string>();
  await db.notes.each((n) => attachmentIds(n.content).forEach((id) => used.add(id)));
  await db.noteVersions.each((v) => attachmentIds(v.content).forEach((id) => used.add(id)));
  await db.cards.each((c) => {
    if (c.deletedAt === null) attachmentIds(`${c.front}\n${c.back}`).forEach((id) => used.add(id));
  });
  const unused = attachments
    .filter((a) => !used.has(a.id) && (skipGrace.has(a.id) || now - a.createdAt > UNUSED_GRACE_MS))
    .map((a) => a.id);
  await db.transaction("rw", db.attachments, db.files, db.outbox, async () => {
    await remove(db, "attachments", unused);
    await db.files.bulkDelete(unused);
  });
  return unused.length;
}

/** An image ready to be written into an export. */
export interface ExportImage {
  name: string;
  type: Attachment["type"];
  data: Uint8Array;
}

/** Images on this device that the given Markdown refers to, by id. */
export async function imagesFor(db: NookDB, contents: string[]): Promise<Map<string, ExportImage>> {
  const ids = [...new Set(contents.flatMap(attachmentIds))];
  const [records, files] = await Promise.all([db.attachments.bulkGet(ids), db.files.bulkGet(ids)]);
  const images = new Map<string, ExportImage>();
  ids.forEach((id, i) => {
    const record = records[i];
    const file = files[i];
    if (record && file && record.deletedAt === null) {
      images.set(id, { name: record.name, type: record.type, data: new Uint8Array(file.data) });
    }
  });
  return images;
}

/** Folder that exported images go into, at the top of the zip. */
export const EXPORT_FOLDER = "attachments";

/** Unique file name for each exported image. */
export function exportFileNames(images: Map<string, ExportImage>): Map<string, string> {
  const names = new Map<string, string>();
  const used = new Set<string>();
  for (const [id, image] of images) {
    // Spaces and brackets would need escaping inside a Markdown link.
    const base = safeFileName(altFromFileName(image.name) || "image").replace(/[\s()<>%]+/g, "-");
    const extension = IMAGE_EXTENSIONS[image.type];
    let name = `${base}.${extension}`;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base}-${i}.${extension}`;
    used.add(name.toLowerCase());
    names.set(id, name);
  }
  return names;
}

/** Points attachment references at the exported files. `depth` is how many folders down the note is. */
export function linkExportedImages(md: string, names: Map<string, string>, depth: number): string {
  return replaceAttachmentUrls(md, (id) => {
    const name = names.get(id);
    return name ? `${"../".repeat(depth)}${EXPORT_FOLDER}/${name}` : null;
  });
}
