import { describe, expect, it } from "vitest";
import type { Tag } from "../model";
import { incomingWins, mergeRecords, stableStringify } from "./merge";

const tag = (over: Partial<Tag> = {}): Tag => ({
  id: "t1",
  createdAt: 1,
  updatedAt: 10,
  deletedAt: null,
  name: "rust",
  color: "orange",
  ...over,
});

describe("incomingWins", () => {
  it("accepts records that do not exist yet", () => {
    expect(incomingWins(undefined, tag())).toBe(true);
  });

  it("prefers the later update", () => {
    expect(incomingWins(tag({ updatedAt: 10 }), tag({ updatedAt: 11 }))).toBe(true);
    expect(incomingWins(tag({ updatedAt: 11 }), tag({ updatedAt: 10 }))).toBe(false);
  });

  it("breaks ties the same way regardless of order", () => {
    const a = tag({ name: "a" });
    const b = tag({ name: "b" });
    expect(incomingWins(a, b)).not.toBe(incomingWins(b, a));
  });

  it("lets a later delete win and a later edit revive", () => {
    const deleted = tag({ updatedAt: 20, deletedAt: 20 });
    expect(incomingWins(tag(), deleted)).toBe(true);
    expect(incomingWins(deleted, tag({ updatedAt: 30 }))).toBe(true);
  });
});

describe("mergeRecords", () => {
  it("returns only records that changed", () => {
    const store = new Map([["t1", tag()]]);
    const changed = mergeRecords(store, [tag(), tag({ id: "t2" }), tag({ updatedAt: 5, name: "old" })]);
    expect(changed.map((t) => t.id)).toEqual(["t2"]);
    expect(store.get("t1")?.name).toBe("rust");
  });

  it("converges when replicas exchange changes in any order", () => {
    const edits = [
      tag({ updatedAt: 12, name: "a" }),
      tag({ updatedAt: 15, name: "b" }),
      tag({ updatedAt: 15, name: "c" }),
      tag({ updatedAt: 13, deletedAt: 13 }),
    ];
    const r1 = new Map<string, Tag>();
    const r2 = new Map<string, Tag>();
    mergeRecords(r1, edits);
    mergeRecords(r2, [...edits].reverse());
    expect(r1.get("t1")).toEqual(r2.get("t1"));
  });
});

describe("stableStringify", () => {
  it("ignores key order", () => {
    expect(stableStringify({ a: 1, b: { d: 1, c: 2 } })).toBe(stableStringify({ b: { c: 2, d: 1 }, a: 1 }));
  });
});
