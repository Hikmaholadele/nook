import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { createBackup, notesToMarkdownZip, parseBackup, restoreBackup, BackupError } from "./backup/backup";
import { cardKey, extractCards } from "./cards/extract";
import { NookDB } from "./local/db";
import { live, save } from "./local/repo";
import type { Note, Notebook } from "./model";
import { syncFields } from "./model";
import { SearchIndex, bookmarkDoc, makeSnippet, noteDoc } from "./search/index";
import { displayTitle, excerpt, relativeTime, safeFileName, stripMarkdown, wikiLinks, wordCount } from "./text";

const note = (over: Partial<Note> = {}): Note => ({
  ...syncFields(1000),
  notebookId: null,
  title: "",
  content: "",
  pinned: false,
  archived: false,
  ...over,
});

describe("text helpers", () => {
  it("strips markdown syntax but keeps words", () => {
    const md = "# Title\n\n**Bold** and _it_ with [a link](https://x.y) and `code`.\n- [ ] task\n> quote";
    expect(stripMarkdown(md)).toBe("Title\n\nBold and it with a link and code.\ntask\nquote");
  });

  it.each([
    ["my_var_name and MAX_BUFFER_SIZE", "my_var_name and MAX_BUFFER_SIZE"],
    ["`user_id` and `order_id`, **`a*b*c`**", "user_id and order_id, a*b*c"],
    ["```py\ndef __init__(self, *args, **kw):\n    # not a heading\n```", "def __init__(self, *args, **kw):\n    # not a heading"],
    ["2 * 3 * 4 and f(*args, **kw)", "2 * 3 * 4 and f(*args, **kw)"],
    [String.raw`2\*3\*4 and snake\_case\_name`, "2*3*4 and snake_case_name"],
    ["***both*** __bold__ _it_, *a **b** c* mito**chond**ria", "both bold it, a b c mitochondria"],
    ["one *line\nanother* line", "one *line\nanother* line"],
    ["[Nook](https://x.org/Nook_(place)) and [[a_b_c|its_own_name]]", "Nook and its_own_name"],
    ["Before\n\n* * *\n> - [x] done\n1. first\n-\nAfter", "Before\n\ndone\nfirst\n\nAfter"],
    ["\uE0000\uE000 `code`", "\uE0000\uE000 code"],
  ])("keeps characters that are not markup: %j", (md, text) => {
    expect(stripMarkdown(md)).toBe(text);
  });

  it("reads long runs of unfinished markup without slowing down", () => {
    for (const part of ["[", "[[", "![", "[a](", "[[a|", "\n", "```\n", "``` ", "*a ", "a* ", "_a a* ", "(", "> "]) {
      const md = `${part.repeat(20_000)}x`;
      const start = performance.now();
      stripMarkdown(md);
      wikiLinks(md);
      expect(performance.now() - start, JSON.stringify(part)).toBeLessThan(500);
    }
  });

  it("derives a title from content when the title is empty", () => {
    expect(displayTitle("", "\n## First line\nmore")).toBe("First line");
    expect(displayTitle("  Mine ", "x")).toBe("Mine");
    expect(displayTitle("", "")).toBe("Untitled");
  });

  it("counts words, finds wiki links and makes excerpts", () => {
    expect(wordCount("# Hello *big* world")).toBe(3);
    expect(wikiLinks("See [[Graph theory]] and [[Sets|sets]] and [[Graph theory]]")).toEqual(["Graph theory", "Sets"]);
    expect(excerpt("a ".repeat(200), 10)).toHaveLength(10);
  });

  it("formats relative times", () => {
    const now = 10_000_000_000;
    expect(relativeTime(now - 1000, now)).toBe("just now");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5m ago");
    expect(relativeTime(now - 3 * 86_400_000, now)).toBe("3d ago");
  });

  it("makes safe file names", () => {
    expect(safeFileName('a/b:c*"d"')).toBe("a b c d");
    expect(safeFileName("   ")).toBe("Untitled");
  });
});

describe("search in code", () => {
  it("finds names with underscores and shows them as written", () => {
    const index = new SearchIndex();
    index.upsert([noteDoc(note({ title: "Buffers", content: "Raise `MAX_BUFFER_SIZE` and `user_id`." }), [])]);
    for (const query of ["MAX_BUFFER_SIZE", "buffer_size", "user_id"]) {
      expect(index.search(query)[0]?.snippet, query).toBe("Raise MAX_BUFFER_SIZE and user_id.");
    }
  });
});

describe("extractCards", () => {
  it("finds inline and Q/A cards and skips code blocks", () => {
    const md = [
      "# Biology",
      "- Powerhouse of the cell :: Mitochondria",
      "```",
      "not :: a card",
      "```",
      "Q: What does DNA stand for?",
      "A: Deoxyribonucleic",
      "acid",
      "",
      "Q: Unanswered question",
      "",
      "Plain text",
    ].join("\n");
    expect(extractCards(md)).toEqual([
      { front: "Powerhouse of the cell", back: "Mitochondria" },
      { front: "What does DNA stand for?", back: "Deoxyribonucleic\nacid" },
    ]);
  });

  it("normalises card keys", () => {
    expect(cardKey({ front: "  What   IS this " })).toBe("what is this");
  });
});

describe("SearchIndex", () => {
  const notes = [
    note({ id: "1", title: "Photosynthesis", content: "Plants turn light into energy in chloroplasts." }),
    note({ id: "2", title: "Cell biology", content: "Mitochondria produce energy for the cell.", notebookId: "bio" }),
    note({ id: "3", title: "Shopping", content: "Buy apples and light bulbs." }),
  ];

  const build = () => {
    const index = new SearchIndex();
    index.sync([
      noteDoc(notes[0], ["science"]),
      noteDoc(notes[1], ["science"]),
      noteDoc(notes[2], []),
      bookmarkDoc({ ...syncFields(), url: "https://example.com/energy", title: "Energy article", description: "", notebookId: null, tags: [], read: false }),
    ]);
    return index;
  };

  it("finds by prefix and ranks title matches first", () => {
    const hits = build().search("photo");
    expect(hits[0]?.id).toBe("1");
    const energy = build().search("energy");
    expect(energy[0]?.title).toBe("Energy article");
    expect(energy).toHaveLength(3);
  });

  it("tolerates typos in longer words", () => {
    expect(build().search("mitochondira")[0]?.id).toBe("2");
  });

  it("filters by kind, notebook and tag", () => {
    const index = build();
    expect(index.search("energy", { kinds: ["note"] })).toHaveLength(2);
    expect(index.search("energy", { notebookId: "bio" }).map((h) => h.id)).toEqual(["2"]);
    expect(index.search("light", { tag: "science" }).map((h) => h.id)).toEqual(["1"]);
  });

  it("falls back to any-word matching", () => {
    expect(build().search("apples chloroplasts").length).toBe(2);
  });

  it("updates and removes documents on sync", () => {
    const index = build();
    index.sync([noteDoc({ ...notes[2], content: "Buy pears", updatedAt: 2000 }, [])]);
    expect(index.size).toBe(1);
    expect(index.search("apples")).toHaveLength(0);
    expect(index.search("pears")).toHaveLength(1);
  });

  it("prepares a document again only when the item or its tags changed", () => {
    const index = build();
    const [n] = notes;
    const fresh = noteDoc(n, ["science"]);
    const reuse = (id: string, updatedAt: number, tags: string[]) => index.reuse(`note:${id}`, updatedAt, tags, () => fresh);
    const kept = reuse(n.id, n.updatedAt, ["science"]);
    expect(kept).not.toBe(fresh);
    expect(kept).toEqual(fresh);
    expect(reuse(n.id, n.updatedAt + 1, ["science"])).toBe(fresh);
    expect(reuse(n.id, n.updatedAt, ["biology"])).toBe(fresh);
    expect(reuse("not indexed", n.updatedAt, [])).toBe(fresh);
  });

  it("builds snippets around the first match", () => {
    const text = `${"lorem ".repeat(60)}needle ${"ipsum ".repeat(60)}`;
    const s = makeSnippet(text, ["needle"], 60);
    expect(s).toContain("needle");
    expect(s.startsWith("…")).toBe(true);
  });
});

describe("backup", () => {
  it("round-trips through JSON and merges without overwriting newer data", async () => {
    const source = new NookDB(`backup-src-${Math.random()}`);
    await save(source, "notes", [note({ id: "a", title: "A" }), note({ id: "b", title: "B" })]);
    const backup = await createBackup(source);
    const json = JSON.stringify(backup);

    const target = new NookDB(`backup-dst-${Math.random()}`);
    const [newer] = await save(target, "notes", note({ id: "a", title: "A, edited later" }));
    // Make sure the local copy is strictly newer than the backup copy.
    await target.notes.put({ ...newer, updatedAt: newer.updatedAt + 10_000 });

    const summary = await restoreBackup(target, parseBackup(json));
    expect(summary).toEqual({ added: 1, updated: 0, skipped: 1 });
    const titles = (await live(target, "notes")).map((n) => n.title).sort();
    expect(titles).toEqual(["A, edited later", "B"]);
    expect(await target.outbox.count()).toBe(2);
  });

  it("rejects files that are not backups", () => {
    expect(() => parseBackup("not json")).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ format: "other" }))).toThrow(BackupError);
    const damaged = { format: "nook-backup", version: 1, exportedAt: "", data: { notes: [{ id: 1 }] } };
    expect(() => parseBackup(JSON.stringify(damaged))).toThrow(BackupError);
  });

  it("restores notes too long to sync, and everything else when one item is damaged", async () => {
    const source = new NookDB(`backup-src-${Math.random()}`);
    const long = "x".repeat(1_000_001);
    await save(source, "notes", [note({ id: "long", content: long }), note({ id: "fine", title: "Fine" })]);
    const backup = await createBackup(source);
    backup.data.notes.push({ ...note({ id: "broken" }), pinned: "yes" } as never);
    backup.files = { image: "not base64!" };

    const parsed = parseBackup(JSON.stringify(backup));
    expect(parsed.damaged).toBe(2);
    const target = new NookDB(`backup-dst-${Math.random()}`);
    expect(await restoreBackup(target, parsed)).toEqual({ added: 2, updated: 0, skipped: 0 });
    expect((await target.notes.get("long"))?.content).toBe(long);
    expect((await target.notes.get("fine"))?.title).toBe("Fine");
  });

  it("restores nothing when storing fails halfway", async () => {
    const source = new NookDB(`backup-src-${Math.random()}`);
    await save(source, "notes", note({ id: "a" }));
    const backup = await createBackup(source);
    backup.data.bookmarks = [{ id: null } as never]; // refused by the database
    const target = new NookDB(`backup-dst-${Math.random()}`);
    await expect(restoreBackup(target, backup)).rejects.toThrow();
    expect(await target.notes.count()).toBe(0);
    expect(await target.outbox.count()).toBe(0);
  });

  it("exports notes as markdown files in notebook folders", () => {
    const notebooks: Notebook[] = [
      { ...syncFields(), id: "work", name: "Work", parentId: null, icon: null, sortOrder: 0 },
      { ...syncFields(), id: "proj", name: "Projects", parentId: "work", icon: null, sortOrder: 0 },
    ];
    const zip = notesToMarkdownZip(
      [
        note({ id: "1", title: "Plan", content: "Ship it", notebookId: "proj" }),
        note({ id: "2", title: "Plan", content: "Again", notebookId: "proj" }),
        note({ id: "3", title: "Loose", content: "x" }),
        note({ id: "4", title: "Gone", content: "x", deletedAt: 5 }),
      ],
      notebooks,
      new Map([["1", ["q1", "roadmap"]]]),
    );
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(["Loose.md", "Work/Projects/Plan (2).md", "Work/Projects/Plan.md"]);
    const plan = strFromU8(files["Work/Projects/Plan.md"]);
    expect(plan).toContain('tags: ["q1", "roadmap"]');
    expect(plan.endsWith("Ship it")).toBe(true);
  });
});
