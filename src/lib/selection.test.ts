import { describe, expect, it } from "vitest";
import { EMPTY_SELECTION, extendTo, selectAll, toggle } from "./selection";

const order = ["a", "b", "c", "d", "e"];
const ids = (s: { ids: ReadonlySet<string> }) => [...s.ids].sort();

describe("list selection", () => {
  it("toggles items and remembers the last one as the anchor", () => {
    const one = toggle(EMPTY_SELECTION, "b");
    expect(ids(one)).toEqual(["b"]);
    expect(one.anchor).toBe("b");
    expect(ids(toggle(one, "b"))).toEqual([]);
    expect(ids(EMPTY_SELECTION)).toEqual([]);
  });

  it("extends from the anchor in either direction and keeps earlier picks", () => {
    const start = toggle(toggle(EMPTY_SELECTION, "a"), "c");
    expect(ids(extendTo(start, "e", order))).toEqual(["a", "c", "d", "e"]);
    const back = extendTo(toggle(EMPTY_SELECTION, "d"), "b", order);
    expect(ids(back)).toEqual(["b", "c", "d"]);
    // The anchor stays put, so the next Shift+click starts from the same place.
    expect(back.anchor).toBe("d");
  });

  it("selects just the item when the anchor is missing or no longer listed", () => {
    expect(ids(extendTo(EMPTY_SELECTION, "c", order))).toEqual(["c"]);
    expect(extendTo({ ids: new Set(), anchor: "gone" }, "c", order)).toEqual({ ids: new Set(["c"]), anchor: "c" });
  });

  it("selects everything", () => {
    expect(ids(selectAll(order))).toEqual(order);
  });
});
