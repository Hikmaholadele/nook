import { IMAGE_EXTENSIONS, prepareImage, sniffImageType, type PreparedImage } from "../attachments/image";
import { ATTACHMENT_SCHEME, altFromFileName } from "../attachments/refs";
import type { NookDB } from "../local/db";
import { live } from "../local/repo";
import { newId } from "../model";

/**
 * Images that imported Markdown refers to by path: finding the references,
 * finding the files they mean, and turning those into attachments.
 */

/** Largest image file read during an import. Larger ones than the storage limit are scaled down. */
export const MAX_SOURCE_IMAGE_BYTES = 30_000_000;

const IMPORTABLE = new Set<string>([...Object.values(IMAGE_EXTENSIONS), "jpeg"]);
/** Other image formats, which can be embedded in a note but not stored. */
const UNSUPPORTED = new Set(["svg", "bmp", "heic", "heif", "tif", "tiff"]);

const extension = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? "";

/** Whether a file name looks like an image Nook can store. The contents are checked later. */
export const hasImageExtension = (path: string) => IMPORTABLE.has(extension(path));

/** An image file that came with the imported notes. */
export interface ImportImage {
  name: string;
  data: Blob;
}

export interface ImageRef {
  /** The path as written in the note. */
  target: string;
  /** Obsidian's `![[photo.png]]`, which names a file wherever it is. */
  embed: boolean;
}

// Everything that must be read as a whole to tell images from code, in one
// expression so that whichever starts first wins. The groups count through.
const TOKENS = new RegExp(
  [
    // A fenced code block, up to its closing fence or the end of the note. [1] the fence
    String.raw`^(?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(\x60{3,}(?=[^\x60\n]*$)|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[ \t>]*\1[\x60~]*[ \t]*$|(?![\s\S]))|(?![\s\S]))`,
    // An escaped character
    String.raw`\\[\s\S]`,
    // Inline code, within a paragraph. [2] its backticks
    String.raw`(\x60+)(?!\x60)(?:(?!\n[ \t]*\n)[\s\S])*?[^\x60]\2(?!\x60)|\x60+`,
    // ![[file#heading|label]]. [3] file, [4] label. No part runs into the next embed: with many
    // unfinished ones, each would be read to the end of the line.
    String.raw`!\[\[((?:(?!!\[\[)[^\]|#\n])+)(?:#(?:(?!!\[\[)[^\]|\n])*)?(?:\|((?:(?!!\[\[)[^\]\n])*))?\]\]`,
    // ![alt](path "title"). [5] up to the path, [6] path in <>, [7] path without, [8] the rest
    String.raw`(!\[(?:\\[\s\S]|[^[\]\\]|\[[^[\]]*\])*\]\([ \t]*)(?:<([^<>\n]+)>|((?:\\[^\s]|[^\s()<>\\]|\([^\s()]*\))+))((?:\s+(?:"[^"]*"|'[^']*'))?\s*\))`,
  ].join("|"),
  "gm",
);

/** The local path in a reference, or null for web addresses and other URLs. */
function localPath(target: string): string | null {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target) ? null : target;
}

/**
 * Points local image references at stored images. `replace` returns the id of
 * the attachment, or null to leave the reference as it is. Code is not
 * touched, nor are embedded notes (`![[Other note]]`) and images on the web.
 */
export function replaceImageRefs(md: string, replace: (ref: ImageRef) => string | null): string {
  if (!md.includes("![")) return md;
  return md.replace(TOKENS, (whole: string, ...groups: (string | undefined)[]) => {
    const [, , file, embedLabel, open, angled, bare, close] = groups;
    if (file !== undefined) {
      // In a table the bar before the label is escaped: `![[photo.png\|300]]`.
      const target = file.replace(/\\$/, "").trim();
      const kind = extension(target);
      if (!IMPORTABLE.has(kind) && !UNSUPPORTED.has(kind)) return whole;
      const id = localPath(target) && replace({ target, embed: true });
      if (!id) return whole;
      // `![[photo.png|300]]` sets a width, any other label describes the image.
      const label = embedLabel && !/^\s*\d+(?:x\d+)?\s*$/.test(embedLabel) ? embedLabel : target.split(/[\\/]/).pop()!;
      return `![${altFromFileName(label) || "Image"}](${ATTACHMENT_SCHEME}${id})`;
    }
    const target = angled ?? bare;
    if (target === undefined) return whole;
    const id = localPath(target) && replace({ target, embed: false });
    return id ? `${open}${ATTACHMENT_SCHEME}${id}${close}` : whole;
  });
}

/** Local images some Markdown refers to, once each. */
export function imageRefs(md: string): ImageRef[] {
  const refs = new Map<string, ImageRef>();
  replaceImageRefs(md, (ref) => {
    refs.set(refKey(ref), ref);
    return null;
  });
  return [...refs.values()];
}

export const refKey = (ref: ImageRef) => `${ref.embed ? "[[" : "("}${ref.target}`;

/** Paths compare without case, and with accents written one way (macOS splits them). */
const normal = (path: string) => path.normalize("NFC").toLowerCase();

/** Joins a folder and a relative path. Null if it leads out of what was picked. */
function join(folder: string[], path: string): string | null {
  const out = [...folder];
  for (const part of path.split(/[\\/]+/)) {
    if (part === "" || part === ".") continue;
    if (part !== "..") out.push(part);
    else if (out.pop() === undefined) return null;
  }
  return out.join("/");
}

/** Ways to read a target: as written, and as a URL with escapes and a query. */
function readings(ref: ImageRef): string[] {
  if (ref.embed) return [ref.target];
  const plain = ref.target.replace(/\\([!-/:-@[-`{-~])/g, "$1");
  const out = new Set<string>();
  for (const path of [plain, plain.replace(/[?#].*$/, "")]) {
    try {
      out.add(decodeURIComponent(path));
    } catch {
      // A stray "%": the path is not URL-encoded.
    }
    out.add(path);
  }
  out.delete("");
  return [...out];
}

/** Finds the files that image references mean, among those picked together. */
export class ImageIndex<T> {
  private readonly byPath = new Map<string, T>();
  private readonly byName = new Map<string, { path: string; file: T }[]>();

  /** `loose`: the files were picked one by one, so their folders are unknown. */
  constructor(private readonly loose = false) {}

  add(path: string, file: T) {
    const key = normal(join([], path) ?? path);
    if (this.byPath.has(key)) return;
    this.byPath.set(key, file);
    const name = key.split("/").pop()!;
    this.byName.set(name, [...(this.byName.get(name) ?? []), { path: key, file }]);
  }

  /** The file meant by a reference in the note at `notePath`, if it is there. */
  find(notePath: string, ref: ImageRef): T | undefined {
    if (this.byPath.size === 0) return undefined;
    const folder = (join([], notePath) ?? "").split("/").slice(0, -1);
    // Next to the note first, then in the folders above it: paths may start
    // at the top of a vault, and the vault may be inside what was picked.
    const folders = folder.map((_, i) => folder.slice(0, folder.length - i)).concat([[]]);
    for (const path of readings(ref)) {
      const order = /^[\\/]/.test(path) ? [...folders].reverse() : folders;
      for (const from of order) {
        const full = join(from, path);
        const file = full !== null && this.byPath.get(normal(full));
        if (file) return file;
      }
      // Obsidian writes only as much of the path as it takes to be unique, so
      // a name that fits several files says nothing about which one is meant.
      if (ref.embed || this.loose || !/[\\/]/.test(path)) {
        const end = normal(join([], path) ?? "");
        const name = end.split("/").pop()!;
        const named = this.byName.get(name) ?? [];
        const matches = named.filter((m) => m.path.endsWith(`/${end}`) || (this.loose && m.path === name));
        if (matches.length === 1) return matches[0].file;
      }
    }
    return undefined;
  }
}

/**
 * What became of an image: "stored" shares an attachment that exists or that
 * another image in the import creates, "new" creates one, the rest are left out.
 */
export type ImportedImage =
  | { status: "stored"; id: string }
  | { status: "new"; id: string; name: string; image: PreparedImage }
  | { status: "unreadable" }
  | { status: "full" };

/**
 * Prepares images for storing. Identical images, in the import or on this
 * device already, share one attachment: it saves space, and it is what lets
 * a second import of the same files recognise the notes it has seen before.
 * `limit` is the most bytes of images to have in total.
 */
export async function prepareImages(
  db: NookDB,
  images: Iterable<ImportImage>,
  limit: number,
  prepare: (file: Blob) => Promise<PreparedImage> = prepareImage,
): Promise<Map<ImportImage, ImportedImage>> {
  const results = new Map<ImportImage, ImportedImage>();
  const stored = await live(db, "attachments");
  let total = stored.reduce((sum, a) => sum + a.size, 0);
  const bySize = new Map<number, string[]>();
  for (const a of stored) bySize.set(a.size, [...(bySize.get(a.size) ?? []), a.id]);
  const added = new Map<string, ArrayBuffer>();

  const findSame = async (data: ArrayBuffer): Promise<string | null> => {
    for (const id of bySize.get(data.byteLength) ?? []) {
      const other = added.get(id) ?? (await db.files.get(id))?.data;
      if (other && sameBytes(data, other)) return id;
    }
    return null;
  };

  for (const file of new Set(images)) {
    try {
      const raw = await file.data.arrayBuffer();
      // As it is first: Nook's own export holds images that were scaled down already.
      let id = sniffImageType(new Uint8Array(raw)) && (await findSame(raw));
      if (!id) {
        const image = await prepare(file.data);
        id = await findSame(image.data);
        if (!id) {
          if (total + image.data.byteLength > limit) {
            results.set(file, { status: "full" });
            continue;
          }
          id = newId();
          total += image.data.byteLength;
          added.set(id, image.data);
          bySize.set(image.data.byteLength, [...(bySize.get(image.data.byteLength) ?? []), id]);
          results.set(file, { status: "new", id, name: file.name, image });
          continue;
        }
      }
      results.set(file, { status: "stored", id });
    } catch {
      results.set(file, { status: "unreadable" });
    }
  }
  return results;
}

function sameBytes(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const [x, y] = [new Uint8Array(a), new Uint8Array(b)];
  return x.every((byte, i) => byte === y[i]);
}
