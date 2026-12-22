import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { deleteNote, createCards, createNote, emptyTrash } from "../actions";
import { createBackup, notesToMarkdownZip, parseBackup, restoreBackup } from "../backup/backup";
import { NookDB } from "../local/db";
import { live } from "../local/repo";
import { syncFields, type Notebook } from "../model";
import { fitWithin, sniffImageType, type PreparedImage } from "./image";
import { altFromFileName, attachmentIdFromUrl, attachmentIds, attachmentImages, attachmentMarkdown } from "./refs";
import { UNUSED_GRACE_MS, addAttachments, imagesFor, removeUnusedAttachments } from "./store";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (...rest: number[]): PreparedImage => ({
  data: new Uint8Array([...PNG, ...rest]).buffer,
  type: "image/png",
  width: 4,
  height: 3,
});
const database = () => new NookDB(`attachments-${Math.random()}`);
const later = () => Date.now() + UNUSED_GRACE_MS + 1_000;

describe("image formats", () => {
  const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

  it("recognises formats by content", () => {
    expect(sniffImageType(new Uint8Array(PNG))).toBe("image/png");
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImageType(bytes("GIF89a...."))).toBe("image/gif");
    expect(sniffImageType(bytes("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(sniffImageType(bytes("0000ftypavif"))).toBe("image/avif");
  });

  it("refuses SVG, HTML and empty files", () => {
    for (const text of ["<svg xmlns='http://www.w3.org/2000/svg'>", "<!doctype html>", "RIFF0000WAVE", ""]) {
      expect(sniffImageType(bytes(text))).toBeNull();
    }
  });

  it("scales down to fit, never up", () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(300, 200, 2000)).toEqual({ width: 300, height: 200 });
    expect(fitWithin(10_000, 1, 2000)).toEqual({ width: 2000, height: 1 });
  });
});

describe("attachment references", () => {
  const id = "0b9f6c1e-1111-4222-8333-444455556666";

  it("round-trips through Markdown", () => {
    const md = attachmentMarkdown(id, "My [draft] photo.final.PNG");
    expect(md).toBe(`![My draft photo.final](attachment:${id})`);
    expect(attachmentIds(`${md} and again ${md}`)).toEqual([id]);
    expect(attachmentIdFromUrl(`attachment:${id}`)).toBe(id);
  });

  it("ignores malformed ids and other URLs", () => {
    expect(attachmentIdFromUrl("attachment:../../secret")).toBeNull();
    expect(attachmentIdFromUrl(`https://example.com/${id}`)).toBeNull();
    expect(attachmentIds("attachment:nope")).toEqual([]);
  });

  it("lists the images in a note once each, in order, with their alt text", () => {
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    const md = `![IMG_1](attachment:${a})\n\ntext ![](attachment:${b} "t") ![again](attachment:${a})`;
    expect(attachmentImages(md)).toEqual([
      { id: a, alt: "IMG_1" },
      { id: b, alt: "" },
    ]);
    expect(attachmentImages(`[link](attachment:${a}) ![web](https://example.com/a.png)`)).toEqual([]);
  });

  it("always has alt text", () => {
    expect(altFromFileName(".png")).toBe("");
    expect(attachmentMarkdown(id, ".png")).toContain("![Image]");
  });
});

describe("attachment storage", () => {
  it("stores the record and file, queueing both", async () => {
    const db = database();
    const [a] = await addAttachments(db, [{ name: "a.png", image: png(1) }]);
    expect(a).toMatchObject({ name: "a.png", type: "image/png", size: 9, width: 4, height: 3 });
    expect(await db.files.get(a.id)).toMatchObject({ uploaded: 0 });
    expect(await db.outbox.get(`attachments:${a.id}`)).toBeDefined();
  });

  it("removes only old images that no note, trashed note or card uses", async () => {
    const db = database();
    const [inNote, inTrash, inCard, unused] = await addAttachments(
      db,
      [1, 2, 3, 4].map((n) => ({ name: `${n}.png`, image: png(n) })),
    );
    await createNote(db, { content: attachmentMarkdown(inNote.id, "x") });
    await deleteNote(db, (await createNote(db, { content: attachmentMarkdown(inTrash.id, "x") })).id);
    await createCards(db, "deck", [{ front: "Q", back: attachmentMarkdown(inCard.id, "x") }]);

    expect(await removeUnusedAttachments(db)).toBe(0); // all are recent
    expect(await removeUnusedAttachments(db, { now: later() })).toBe(1);
    const left = (await live(db, "attachments")).map((a) => a.id).sort();
    expect(left).toEqual([inNote.id, inTrash.id, inCard.id].sort());
    expect(await db.files.get(unused.id)).toBeUndefined();
  });

  it("emptying the trash removes its images at once, except ones used elsewhere", async () => {
    const db = database();
    const [gone, shared, recent] = await addAttachments(
      db,
      [1, 2, 3].map((n) => ({ name: `${n}.png`, image: png(n) })),
    );
    const trashed = await createNote(db, { content: `attachment:${gone.id} attachment:${shared.id}` });
    await createNote(db, { content: attachmentMarkdown(shared.id, "x") });
    await deleteNote(db, trashed.id);
    await emptyTrash(db);
    expect((await live(db, "attachments")).map((a) => a.id).sort()).toEqual([shared.id, recent.id].sort());
  });

  it("re-pulls everything when a device upgrades from a version without images", async () => {
    const name = `upgrade-${Math.random()}`;
    const { default: Dexie } = await import("dexie");
    const old = new Dexie(name);
    old.version(1).stores({ notes: "id, notebookId, updatedAt", outbox: "key, collection", meta: "key" });
    await old.table("meta").bulkPut([{ key: "cursor", value: 42 }, { key: "lastSyncedAt", value: 7 }]);
    await old.table("notes").put({ id: "n", title: "Kept" });
    old.close();
    const db = new NookDB(name);
    expect(await db.meta.get("cursor")).toBeUndefined();
    expect(await db.meta.get("lastSyncedAt")).toBeDefined();
    expect((await db.notes.get("n"))?.title).toBe("Kept");
  });
});

describe("images in exports", () => {
  it("round-trips images through a JSON backup", async () => {
    const source = database();
    const [a] = await addAttachments(source, [{ name: "a.png", image: png(200, 0, 255) }]);
    const target = database();
    const backup = JSON.stringify(await createBackup(source));
    await restoreBackup(target, parseBackup(backup));
    const file = await target.files.get(a.id);
    expect([...new Uint8Array(file!.data)]).toEqual([...PNG, 200, 0, 255]);
    expect(file!.uploaded).toBe(0);

    // Restoring again must not queue the file for upload once more.
    await target.files.update(a.id, { uploaded: 1 });
    await restoreBackup(target, parseBackup(backup));
    expect((await target.files.get(a.id))?.uploaded).toBe(1);
  });

  it("still restores backups made before images existed", async () => {
    const backup = await createBackup(database());
    delete backup.files;
    delete (backup.data as Partial<typeof backup.data>).attachments;
    expect(await restoreBackup(database(), parseBackup(JSON.stringify(backup)))).toEqual({ added: 0, updated: 0, skipped: 0 });
  });

  it("writes image files next to exported notes and links to them", async () => {
    const db = database();
    const work: Notebook = { ...syncFields(), name: "Work", parentId: null, icon: null, sortOrder: 0 };
    const [a, b] = await addAttachments(db, [
      { name: "my photo.png", image: png(1) },
      { name: "my photo.png", image: png(2) },
    ]);
    const missing = crypto.randomUUID();
    const deep = await createNote(db, { title: "Deep", notebookId: work.id, content: attachmentMarkdown(a.id, a.name) });
    const top = await createNote(db, { title: "Top", content: `${attachmentMarkdown(b.id, b.name)} ![x](attachment:${missing})` });
    const images = await imagesFor(db, [deep.content, top.content]);
    const files = unzipSync(notesToMarkdownZip([deep, top], [work], new Map(), images));

    expect(Object.keys(files).sort()).toEqual([
      "Top.md",
      "Work/Deep.md",
      "attachments/my-photo-2.png",
      "attachments/my-photo.png",
    ]);
    expect(strFromU8(files["Work/Deep.md"])).toContain("![my photo](../attachments/my-photo.png)");
    expect(strFromU8(files["Top.md"])).toContain("![my photo](attachments/my-photo-2.png)");
    expect(strFromU8(files["Top.md"])).toContain(`attachment:${missing}`);
    expect(files["attachments/my-photo-2.png"].at(-1)).toBe(2);
  });
});
