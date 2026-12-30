import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createNotebook, createNote } from "../actions";
import { sniffImageType, type PreparedImage } from "../attachments/image";
import { attachmentIds } from "../attachments/refs";
import { addAttachments, imagesFor } from "../attachments/store";
import { notesToMarkdownZip } from "../backup/backup";
import { NookDB } from "../local/db";
import { live } from "../local/repo";
import { ImageIndex, imageRefs, replaceImageRefs, type ImageRef } from "./images";
import { importNotes, parseImportSources, type ImportSource } from "./markdown";

const fresh = () => new NookDB(`import-images-${Math.random()}`);
const png = (...rest: number[]) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...rest]);
const blob = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes]);

/** Stands in for the browser's codecs: keeps the file, and refuses what is not an image. */
async function prepareImage(file: Blob): Promise<PreparedImage> {
  const data = await file.arrayBuffer();
  const type = sniffImageType(new Uint8Array(data));
  if (!type) throw new Error("not an image");
  return { data, type, width: 4, height: 3 };
}

const run = (db: NookDB, sources: ImportSource[], imageLimit?: number) => {
  const { notes, skipped } = parseImportSources(sources);
  return importNotes(db, notes, { skipped, prepareImage, imageLimit });
};
const targets = (md: string) => imageRefs(md).map((r) => r.target);
const contentOf = async (db: NookDB, title: string) => (await live(db, "notes")).find((n) => n.title === title)?.content;

describe("image references", () => {
  it("finds Markdown images and Obsidian embeds", () => {
    expect(
      imageRefs('![a](one.png) ![b](<two words.png> "Title") [![c](img/three(1).png)](https://x.y) ![[four.jpg|300]]'),
    ).toEqual([
      { target: "one.png", embed: false },
      { target: "two words.png", embed: false },
      { target: "img/three(1).png", embed: false },
      { target: "four.jpg", embed: true },
    ]);
  });

  it("leaves out web images, stored images, links and embedded notes", () => {
    expect(
      targets(
        "![](https://a.b/c.png) ![](//a.b/c.png) ![](data:image/png;base64,AA) [link](a.png) ![[Other note]] [[a.png]] " +
          "![](attachment:0b9f6c1e-1111-4222-8333-444455556666)",
      ),
    ).toEqual([]);
  });

  it("does not touch code or escaped text", () => {
    const md = [
      "`![a](a.png)` and ``x ` ![b](b.png)`` and \\![c](c.png)",
      "",
      "```md",
      "![d](d.png)",
      "```",
      "",
      "> - ~~~~",
      ">   ![e](e.png)",
      ">   ~~~",
      ">   ~~~~",
      "",
      "A lone ` tick",
      "",
      "![yes](yes.png) `",
      "",
      "```",
      "![never closed](f.png)",
    ].join("\n");
    expect(targets(md)).toEqual(["yes.png"]);
    expect(replaceImageRefs(md, () => "ID")).toBe(md.replace("(yes.png)", "(attachment:ID)"));
  });

  it("keeps alt text and titles, and names embeds after their label or file", () => {
    const replace = (md: string) => replaceImageRefs(md, () => "ID");
    expect(replace('![A [b] c](<x y.png> "T")')).toBe('![A [b] c](attachment:ID "T")');
    expect(replace("![[img/My photo.png]]")).toBe("![My photo](attachment:ID)");
    expect(replace("![[photo.png|300x200]]")).toBe("![photo](attachment:ID)");
    expect(replace("![[photo.png|The harbour]]")).toBe("![The harbour](attachment:ID)");
    expect(replace("| ![[photo.png\\|300]] | ![[b.png\\|The harbour]] |")).toBe(
      "| ![photo](attachment:ID) | ![The harbour](attachment:ID) |",
    );
    expect(replace("![[drawing.svg]] ![[Note]]")).toBe("![drawing](attachment:ID) ![[Note]]");
  });

  it("reads an embed that follows an unfinished one", () => {
    for (const start of ["![[", "![[draft ", "![[a.png#", "![[a.png|"]) {
      expect(targets(`${start}![[photo.png]]`)).toEqual(["photo.png"]);
    }
  });

  it("copes with long runs of unfinished syntax", () => {
    for (const part of ["![", "![a](", "`", "![[", "> - ", "``` ", "\\", "![a](b ", "` `` ", "![[a#", "![[a|"]) {
      const md = `![ok](ok.png)\n${part.repeat(20_000)}`;
      const started = performance.now();
      expect(replaceImageRefs(md, () => null)).toBe(md);
      expect(performance.now() - started).toBeLessThan(5_000);
    }
  });
});

describe("ImageIndex", () => {
  const index = (paths: string[], loose = false) => {
    const files = new ImageIndex<string>(loose);
    for (const p of paths) files.add(p, p);
    return (note: string, target: string, embed = false) => files.find(note, { target, embed } satisfies ImageRef);
  };

  it("looks next to the note, then in the folders above it", () => {
    const find = index(["Vault/a.png", "Vault/Work/a.png", "Vault/img/b.png"]);
    expect(find("Vault/Work/n.md", "a.png")).toBe("Vault/Work/a.png");
    expect(find("Vault/Work/n.md", "../a.png")).toBe("Vault/a.png");
    expect(find("Vault/Work/n.md", "./../img/b.png")).toBe("Vault/img/b.png");
    expect(find("Vault/Work/n.md", "img/b.png")).toBe("Vault/img/b.png");
    expect(find("Vault/Work/n.md", "/a.png")).toBe("Vault/a.png");
    expect(find("Vault/Work/n.md", "../../../a.png")).toBeUndefined();
  });

  it("reads URL escapes, queries, case and accents", () => {
    const find = index(["My photo.PNG", "100%.png", "a#1.png", "cafe\u0301.png"]);
    expect(find("n.md", "my%20photo.png")).toBe("My photo.PNG");
    expect(find("n.md", "My%20photo.png?w=20#x")).toBe("My photo.PNG");
    expect(find("n.md", "100%.png")).toBe("100%.png");
    expect(find("n.md", "a%231.png")).toBe("a#1.png");
    expect(find("n.md", "caf\u00e9.png")).toBe("cafe\u0301.png");
  });

  it("finds a file by name anywhere, unless several have that name", () => {
    const find = index(["V/x/one.png", "V/x/two.png", "V/y/two.png"]);
    expect(find("V/n.md", "one.png", true)).toBe("V/x/one.png");
    expect(find("V/n.md", "one.png")).toBe("V/x/one.png");
    expect(find("V/n.md", "two.png", true)).toBeUndefined();
    expect(find("V/n.md", "y/two.png", true)).toBe("V/y/two.png");
    // A full path that is wrong is not a hint to look elsewhere.
    expect(find("V/n.md", "z/one.png")).toBeUndefined();
  });

  it("goes by name alone for files picked one by one", () => {
    expect(index(["one.png"], true)("n.md", "assets/one.png")).toBe("one.png");
    expect(index(["one.png"])("n.md", "assets/one.png")).toBeUndefined();
  });
});

describe("importing notes with images", () => {
  it("stores the images notes use and points the notes at them", async () => {
    const db = fresh();
    const summary = await run(db, [
      { path: "Vault/Trip.md", data: "![Harbour](img/a.png)\n\n![[b.png]]\n\n![gone](img/c.png)" },
      { path: "Vault/Same.md", data: "![](img/copy.png)" },
      { path: "Vault/img/a.png", data: blob(png(1)) },
      { path: "Vault/img/copy.png", data: blob(png(1)) },
      { path: "Vault/img/b.png", data: blob(png(2)) },
      { path: "Vault/img/unused.png", data: blob(png(3)) },
    ]);
    expect(summary).toMatchObject({ notes: 2, images: 2, imagesMissing: 1, imagesOverLimit: 0, skipped: 1 });

    const trip = (await contentOf(db, "Trip"))!;
    const [a, b] = attachmentIds(trip);
    expect(trip).toBe(`![Harbour](attachment:${a})\n\n![b](attachment:${b})\n\n![gone](img/c.png)`);
    expect(await contentOf(db, "Same")).toBe(`![](attachment:${a})`);
    expect(await db.attachments.get(a)).toMatchObject({ name: "a.png", type: "image/png", size: 9 });
    expect([...new Uint8Array((await db.files.get(b))!.data)]).toEqual([...png(2)]);
    expect(await db.outbox.get(`attachments:${a}`)).toBeDefined();
  });

  it("reads images from the same zip only", async () => {
    const db = fresh();
    const one = zipSync({ "n/One.md": strToU8("![](../img/a.png)"), "img/a.png": png(1), "img/unused.png": png(2) });
    const two = zipSync({ "n/Two.md": strToU8("![](../img/a.png)") });
    const summary = await run(db, [
      { path: "one.zip", data: one },
      { path: "two.zip", data: two },
    ]);
    expect(summary).toMatchObject({ notes: 2, images: 1, imagesMissing: 1, skipped: 1 });
    expect(await contentOf(db, "Two")).toBe("![](../img/a.png)");
  });

  it("recognises notes and images it has imported before", async () => {
    const db = fresh();
    const files = [
      { path: "V/a.md", data: "![](a.png)" },
      { path: "V/a.png", data: blob(png(1)) },
    ];
    await run(db, files);
    expect(await run(db, files)).toMatchObject({ notes: 0, duplicates: 1, images: 0, completed: 0 });
    expect(await live(db, "notes")).toHaveLength(1);
    expect(await live(db, "attachments")).toHaveLength(1);
  });

  it("adds the images to a note that was imported without them", async () => {
    const db = fresh();
    const note = { path: "V/a.md", data: "Text\n\n![](a.png)" };
    expect(await run(db, [note])).toMatchObject({ notes: 1, imagesMissing: 1 });
    const [before] = await live(db, "notes");
    const summary = await run(db, [note, { path: "V/a.png", data: blob(png(1)) }]);
    expect(summary).toMatchObject({ notes: 0, completed: 1, images: 1, imagesMissing: 0, duplicates: 0 });
    const notes = await live(db, "notes");
    expect(notes.map((n) => n.id)).toEqual([before.id]);
    expect(attachmentIds(notes[0].content)).toHaveLength(1);
  });

  it("leaves out damaged images and those over the storage limit, but keeps the notes", async () => {
    const db = fresh();
    const summary = await run(
      db,
      [
        { path: "V/a.md", data: "![](a.png) ![](b.png) ![](fake.png)" },
        { path: "V/a.png", data: blob(png(1)) },
        { path: "V/b.png", data: blob(png(2)) },
        { path: "V/fake.png", data: blob(strToU8("<svg>") as Uint8Array<ArrayBuffer>) },
      ],
      10,
    );
    expect(summary).toMatchObject({ notes: 1, images: 1, imagesMissing: 1, imagesOverLimit: 1 });
    expect(await contentOf(db, "a")).toMatch(/^!\[\]\(attachment:[0-9a-f-]+\) !\[\]\(b\.png\) !\[\]\(fake\.png\)$/);
  });

  it("round-trips images through Nook's own Markdown export", async () => {
    const source = fresh();
    const work = await createNotebook(source, "Work");
    const [photo] = await addAttachments(source, [{ name: "My photo.png", image: await prepareImage(blob(png(7))) }]);
    const note = await createNote(source, { title: "Plan", content: `![Us](attachment:${photo.id})`, notebookId: work.id });
    const zip = notesToMarkdownZip([note], [work], new Map(), await imagesFor(source, [note.content]));

    const target = fresh();
    expect(await run(target, [{ path: "nook.zip", data: zip }])).toMatchObject({ notes: 1, images: 1, imagesMissing: 0, skipped: 0 });
    const copy = (await contentOf(target, "Plan"))!;
    expect(copy).toMatch(/^!\[Us\]\(attachment:/);
    expect([...new Uint8Array((await target.files.get(attachmentIds(copy)[0]))!.data)]).toEqual([...png(7)]);
    // Back into the account it came from, nothing is new.
    expect(await run(source, [{ path: "nook.zip", data: zip }])).toMatchObject({ notes: 0, duplicates: 1, images: 0 });
  });
});
