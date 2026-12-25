import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createNotebook, createNote, ensureTag } from "../actions";
import { notesToMarkdownZip } from "../backup/backup";
import { NookDB } from "../local/db";
import { live } from "../local/repo";
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_FILES,
  MAX_NOTE_BYTES,
  describeImport,
  importNotes,
  parseFrontMatter,
  parseImportSources,
  parseMarkdownFile,
  readFiles,
  type ImportSummary,
} from "./markdown";

const fresh = () => new NookDB(`import-${Math.random()}`);
const NOW = Date.UTC(2026, 11, 17);
const NOTHING: ImportSummary = {
  notes: 0,
  notebooks: 0,
  tags: 0,
  duplicates: 0,
  skipped: 0,
  completed: 0,
  images: 0,
  imagesMissing: 0,
  imagesOverLimit: 0,
};

describe("parseFrontMatter", () => {
  it("reads scalars, quoted strings, inline lists and block lists", () => {
    const { data, body } = parseFrontMatter(
      [
        "---",
        'title: "Plan: \\"Q1\\""',
        "author: 'O''Brien'",
        'tags: [work, "deep focus", \'a, b\']',
        "aliases:",
        "  - one",
        "  - \"two\"",
        "created: 2025-03-04",
        "---",
        "# Body",
      ].join("\n"),
    );
    expect(data).toEqual({
      title: 'Plan: "Q1"',
      author: "O'Brien",
      tags: ["work", "deep focus", "a, b"],
      aliases: ["one", "two"],
      created: "2025-03-04",
    });
    expect(body).toBe("# Body");
  });

  it("leaves text without closed front matter untouched", () => {
    expect(parseFrontMatter("---\ntitle: x\nno end")).toEqual({ data: {}, body: "---\ntitle: x\nno end" });
    expect(parseFrontMatter("Hello\n---\n")).toEqual({ data: {}, body: "Hello\n---\n" });
  });

  it("keeps notes that open with a horizontal rule above ordinary text", () => {
    const text = "---\nA quick intro paragraph.\n---\n\nThe rest of the note.";
    expect(parseFrontMatter(text)).toEqual({ data: {}, body: text });
    expect(parseMarkdownFile("Intro.md", text, NOW)?.content).toBe(text);
  });

  it("accepts comments, indented continuations and keys with spaces", () => {
    const { data, body } = parseFrontMatter(
      ["---", "# exported", "title: T", "summary: |", "  line one", "  line two", "Due date: 2025-01-02", "---", "Body"].join("\n"),
    );
    expect(data.title).toBe("T");
    expect(body).toBe("Body");
  });

  it("accepts empty front matter and the ... terminator", () => {
    expect(parseFrontMatter("---\n---\nText")).toEqual({ data: {}, body: "Text" });
    expect(parseFrontMatter("---\ntitle: T\n...\nText").data.title).toBe("T");
  });
});

describe("parseMarkdownFile", () => {
  it("uses folders as notebooks and the file name as the title", () => {
    expect(parseMarkdownFile("Vault/Work/Weekly plan.md", "Ship it", NOW)).toEqual({
      folders: ["Vault", "Work"],
      title: "Weekly plan",
      content: "Ship it",
      tags: [],
      createdAt: null,
    });
  });

  it("prefers the front matter title, tags and created date", () => {
    const note = parseMarkdownFile(
      "a.md",
      '\uFEFF---\r\ntitle: "Real title"\r\ntags: [#Rust, rust, wasm]\r\ncreated: 2025-01-02T03:04:05.000Z\r\n---\r\nLine 1\r\nLine 2',
      NOW,
    );
    expect(note).toMatchObject({
      title: "Real title",
      content: "Line 1\nLine 2",
      tags: ["Rust", "wasm"],
      createdAt: Date.UTC(2025, 0, 2, 3, 4, 5),
    });
  });

  it("accepts comma separated tags and ignores bad or future dates", () => {
    expect(parseMarkdownFile("a.md", "---\ntags: one, two three\ndate: nonsense\n---\n", NOW)).toMatchObject({
      tags: ["one", "two", "three"],
      createdAt: null,
    });
    expect(parseMarkdownFile("a.md", "---\ncreated: 2999-01-01\n---\n", NOW)?.createdAt).toBeNull();
  });

  it("skips non-notes and hidden paths, and ignores parent references", () => {
    expect(parseMarkdownFile("photo.png", "x")).toBeNull();
    expect(parseMarkdownFile("Vault/.obsidian/workspace.md", "x")).toBeNull();
    expect(parseMarkdownFile("__MACOSX/a.md", "x")).toBeNull();
    expect(parseMarkdownFile("../../etc/./notes.markdown", "x")?.folders).toEqual(["etc"]);
    expect(parseMarkdownFile("Notes\\Daily\\todo.txt", "x")).toMatchObject({ folders: ["Notes", "Daily"], title: "todo" });
  });
});

describe("parseImportSources", () => {
  it("expands zips, skipping hidden entries, folders and other files", () => {
    const zip = zipSync({
      "Work/plan.md": strToU8("Plan"),
      "Work/": new Uint8Array(),
      ".obsidian/app.md": strToU8("x"),
      "Work/image.png": new Uint8Array([1, 2, 3]),
    });
    const { notes, skipped } = parseImportSources(
      [
        { path: "export.zip", data: zip },
        { path: "loose.md", data: "Loose" },
        { path: "readme.pdf", data: null },
      ],
      NOW,
    );
    expect(notes.map((n) => [n.folders.join("/"), n.title])).toEqual([
      ["Work", "plan"],
      ["", "loose"],
    ]);
    expect(skipped).toBe(2);
  });

  it("skips oversized notes, broken zips and files past the limit", () => {
    const big = "x".repeat(MAX_NOTE_BYTES + 1);
    expect(parseImportSources([{ path: "big.md", data: big }]).skipped).toBe(1);
    expect(parseImportSources([{ path: "bad.zip", data: new Uint8Array([1, 2, 3]) }]).skipped).toBe(1);
    const many = Array.from({ length: MAX_IMPORT_FILES + 2 }, (_, i) => ({ path: `${i}.md`, data: "x" }));
    const result = parseImportSources(many);
    expect(result.notes).toHaveLength(MAX_IMPORT_FILES);
    expect(result.skipped).toBe(2);
  });
});

describe("importNotes", () => {
  it("creates notebooks, notes and tags, reusing what already exists", async () => {
    const db = fresh();
    const work = await createNotebook(db, "Work");
    const rust = await ensureTag(db, "rust");
    const { notes, skipped } = parseImportSources(
      [
        { path: "work/Projects/a.md", data: "---\ntags: [Rust, ideas]\ncreated: 2025-05-05\n---\nA" },
        { path: "work/Projects/b.md", data: "B" },
        { path: "Personal/c.md", data: "C" },
        { path: "root.md", data: "R" },
      ],
      NOW,
    );
    const summary = await importNotes(db, notes, { skipped, now: NOW });
    expect(summary).toEqual({ ...NOTHING, notes: 4, notebooks: 2, tags: 1 });

    const notebooks = await live(db, "notebooks");
    const projects = notebooks.find((n) => n.name === "Projects");
    expect(projects?.parentId).toBe(work.id);
    expect(notebooks.find((n) => n.name === "Personal")?.parentId).toBeNull();

    const saved = await live(db, "notes");
    const a = saved.find((n) => n.title === "a");
    expect(a).toMatchObject({ notebookId: projects?.id, content: "A", createdAt: Date.UTC(2025, 4, 5) });
    expect(saved.find((n) => n.title === "root")?.notebookId).toBeNull();

    const links = (await live(db, "noteTags")).filter((l) => l.noteId === a?.id);
    const ideas = (await live(db, "tags")).find((t) => t.name === "ideas");
    expect(links.map((l) => l.tagId).sort()).toEqual([rust.id, ideas?.id].sort());
    expect(await db.outbox.count()).toBeGreaterThan(0);
  });

  it("does not duplicate notes when the same files are imported twice", async () => {
    const db = fresh();
    const files = [
      { path: "Inbox/one.md", data: "Same" },
      { path: "Inbox/one copy.md", data: "---\ntitle: one\n---\nSame" },
    ];
    const first = await importNotes(db, parseImportSources(files).notes);
    expect(first).toMatchObject({ notes: 1, notebooks: 1, duplicates: 1 });
    const second = await importNotes(db, parseImportSources(files).notes);
    expect(second).toMatchObject({ notes: 0, notebooks: 0, duplicates: 2 });
    expect(await live(db, "notes")).toHaveLength(1);
  });

  it("round-trips Nook's own Markdown export", async () => {
    const source = fresh();
    const work = await createNotebook(source, "Work");
    const proj = await createNotebook(source, "Projects", work.id);
    const note = await createNote(source, { title: "Plan", content: "# Plan\n\n- [ ] ship", notebookId: proj.id });
    const zip = notesToMarkdownZip([note], await live(source, "notebooks"), new Map([[note.id, ["q1"]]]));

    const target = fresh();
    const parsed = parseImportSources([{ path: "nook-notes.zip", data: zip }]);
    await importNotes(target, parsed.notes);
    const [copy] = await live(target, "notes");
    expect(copy).toMatchObject({ title: "Plan", content: "# Plan\n\n- [ ] ship", createdAt: note.createdAt });
    const folders = await live(target, "notebooks");
    expect(folders.find((n) => n.id === copy.notebookId)?.name).toBe("Projects");
    expect((await live(target, "tags")).map((t) => t.name)).toEqual(["q1"]);
  });
});

describe("readFiles", () => {
  it("uses folder-relative paths, does not read files that cannot be imported and leaves images unread", async () => {
    const inFolder = new File(["Hi"], "a.md");
    Object.defineProperty(inFolder, "webkitRelativePath", { value: "Vault/a.md" });
    const sources = await readFiles([
      inFolder,
      new File(["x"], "pic.png"),
      new File(["x"], ".DS_Store"),
      new File([new Uint8Array([80, 75])], "notes.zip"),
      new File(["x".repeat(MAX_NOTE_BYTES + 1)], "huge.md"),
    ]);
    expect(sources.map((s) => [s.path, s.data === null ? null : typeof s.data])).toEqual([
      ["Vault/a.md", "string"],
      ["pic.png", "object"],
      ["notes.zip", "object"],
      ["huge.md", null],
    ]);
    expect(sources[1].data).toBeInstanceOf(File);
  });

  it("does not read zips over the import size limit", async () => {
    const zip = new File(["PK"], "vault.zip");
    Object.defineProperty(zip, "size", { value: MAX_IMPORT_BYTES + 1 });
    expect(await readFiles([zip])).toEqual([{ path: "vault.zip", data: null }]);
  });
});

describe("describeImport", () => {
  it("summarises the result in words", () => {
    expect(describeImport({ ...NOTHING, notes: 3, notebooks: 1, tags: 2, duplicates: 1, skipped: 2 })).toBe(
      "Imported 3 notes, 1 new notebook, 2 new tags. 1 note already existed. 2 files skipped.",
    );
    expect(describeImport({ ...NOTHING, notes: 1, notebooks: 0, tags: 0, duplicates: 0, skipped: 0 })).toBe("Imported 1 note.");
    expect(describeImport({ ...NOTHING, notes: 0, notebooks: 0, tags: 0, duplicates: 2, skipped: 1 })).toBe(
      "Nothing new to import: 2 notes already existed. 1 file skipped.",
    );
    expect(describeImport({ ...NOTHING, notes: 0, notebooks: 0, tags: 0, duplicates: 0, skipped: 4 })).toBe(
      "No Markdown notes found (4 files skipped).",
    );
    expect(describeImport({ ...NOTHING, notes: 2, images: 3, imagesMissing: 1, imagesOverLimit: 2 })).toBe(
      "Imported 2 notes, 3 images. 1 image could not be found or read. 2 images left out: image storage is full.",
    );
    expect(describeImport({ ...NOTHING, completed: 1, images: 1, duplicates: 2 })).toBe(
      "Added images to 1 earlier note. 2 notes already existed.",
    );
    expect(describeImport({ ...NOTHING, notes: 1, completed: 1, images: 1 })).toBe(
      "Imported 1 note, 1 image. Added images to 1 earlier note.",
    );
  });
});
