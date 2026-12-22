/**
 * How notes refer to images: `![alt](attachment:<id>)`, where the id is that
 * of an `attachments` record. Being ordinary Markdown, the reference survives
 * copying between notes and into flashcards.
 */

export const ATTACHMENT_SCHEME = "attachment:";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ID = new RegExp(`^${UUID}$`);

export function isAttachmentId(id: string): boolean {
  return ID.test(id);
}

/** The attachment id in an image URL, or null for any other URL. */
export function attachmentIdFromUrl(url: string): string | null {
  if (!url.startsWith(ATTACHMENT_SCHEME)) return null;
  const id = url.slice(ATTACHMENT_SCHEME.length);
  return isAttachmentId(id) ? id : null;
}

/** Ids of every attachment mentioned in some Markdown. */
export function attachmentIds(md: string): string[] {
  return [...new Set([...md.matchAll(new RegExp(`${ATTACHMENT_SCHEME}(${UUID})`, "g"))].map((m) => m[1]))];
}

/** Stored images shown by some Markdown, in order and once each, with their alt text. */
export function attachmentImages(md: string): { id: string; alt: string }[] {
  const images = new Map<string, string>();
  for (const [, alt, id] of md.matchAll(new RegExp(`!\\[([^\\]\\n]*)\\]\\(${ATTACHMENT_SCHEME}(${UUID})[)\\s]`, "g"))) {
    if (!images.has(id)) images.set(id, alt);
  }
  return [...images].map(([id, alt]) => ({ id, alt }));
}

/** Replaces attachment URLs, leaving those `replace` returns null for. */
export function replaceAttachmentUrls(md: string, replace: (id: string) => string | null): string {
  return md.replace(new RegExp(`${ATTACHMENT_SCHEME}(${UUID})`, "g"), (whole, id: string) => replace(id) ?? whole);
}

/** Alt text suggested for a picked file: its name without the extension. */
export function altFromFileName(name: string): string {
  return name
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/[[\]\\\s]+/g, " ")
    .trim()
    .slice(0, 120);
}

export function attachmentMarkdown(id: string, name: string): string {
  return `![${altFromFileName(name) || "Image"}](${ATTACHMENT_SCHEME}${id})`;
}
