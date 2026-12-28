import { describe, expect, it } from "vitest";
import {
  asTree,
  describePlacement,
  dropPositionAt,
  planKeyMove,
  planNotebookMove,
  siblingsOf,
  withChanges,
  type NotebookChange,
} from "./notebook-move";

interface Nb {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
}

const nb = (id: string, parentId: string | null, sortOrder: number): Nb => ({ id, name: id, parentId, sortOrder });

/** Applies a plan and returns each level as ids in sidebar order. */
function apply(list: Nb[], changes: NotebookChange[] | null): Nb[] {
  if (!changes) throw new Error("move refused");
  const byId = new Map(changes.map((c) => [c.id, c]));
  return list.map((n) => (byId.has(n.id) ? { ...n, ...byId.get(n.id)! } : n));
}
const level = (list: Nb[], parentId: string | null) => siblingsOf(list, parentId).map((n) => n.id);

// a, b, c at the top; a contains a1, a2; a1 contains a1x.
const tree = (): Nb[] => [nb("a", null, 1), nb("b", null, 2), nb("c", null, 3), nb("a1", "a", 1), nb("a2", "a", 2), nb("a1x", "a1", 1)];

describe("asTree", () => {
  it("leaves a sound tree as it is", () => {
    expect(asTree(tree())).toEqual(tree());
  });

  it("brings a notebook whose parent is gone to the top level, with what is in it", () => {
    const list = asTree(tree().filter((n) => n.id !== "a"));
    expect(level(list, null)).toEqual(["a1", "a2", "b", "c"]);
    expect(level(list, "a1")).toEqual(["a1x"]);
  });

  it("opens a ring at the same notebook whatever the order", () => {
    const ring = [nb("z", "y", 1), nb("y", "x", 1), nb("x", "z", 1), nb("below", "y", 2), nb("self", "self", 1)];
    for (const list of [asTree(ring), asTree([...ring].reverse())]) {
      expect(level(list, null).sort()).toEqual(["self", "x"]);
      expect(level(list, "x")).toEqual(["y"]);
      expect(level(list, "y")).toEqual(["z", "below"]);
    }
  });
});

describe("planNotebookMove", () => {
  it("reorders among siblings with a single change", () => {
    const list = tree();
    const plan = planNotebookMove(list, "c", "a", "before");
    expect(plan).toEqual([{ id: "c", parentId: null, sortOrder: 0 }]);
    expect(level(apply(list, plan), null)).toEqual(["c", "a", "b"]);

    const between = planNotebookMove(list, "a", "b", "after");
    expect(between).toHaveLength(1);
    expect(level(apply(list, between), null)).toEqual(["b", "a", "c"]);
  });

  it("moves into another notebook as its last child", () => {
    const list = tree();
    const plan = planNotebookMove(list, "c", "a", "inside");
    expect(plan).toEqual([{ id: "c", parentId: "a", sortOrder: 3 }]);
    expect(level(apply(list, plan), "a")).toEqual(["a1", "a2", "c"]);
  });

  it("moves into an empty notebook", () => {
    expect(planNotebookMove(tree(), "b", "c", "inside")).toEqual([{ id: "b", parentId: "c", sortOrder: 1 }]);
  });

  it("moves a nested notebook to another level next to a target", () => {
    const list = tree();
    const plan = planNotebookMove(list, "a1x", "b", "before");
    const after = apply(list, plan);
    expect(level(after, null)).toEqual(["a", "a1x", "b", "c"]);
    expect(level(after, "a1")).toEqual([]);
  });

  it("moves to the end of the top level with a null target", () => {
    const list = tree();
    const after = apply(list, planNotebookMove(list, "a2", null, "inside"));
    expect(level(after, null)).toEqual(["a", "b", "c", "a2"]);
  });

  it("refuses moves into itself or its own sub-notebooks", () => {
    const list = tree();
    expect(planNotebookMove(list, "a", "a", "inside")).toBeNull();
    expect(planNotebookMove(list, "a", "a1", "inside")).toBeNull();
    expect(planNotebookMove(list, "a", "a1x", "before")).toBeNull();
    expect(planNotebookMove(list, "a", "a1", "after")).toBeNull();
    expect(planNotebookMove(list, "missing", "a", "inside")).toBeNull();
    expect(planNotebookMove(list, "a", "missing", "inside")).toBeNull();
  });

  it("returns no changes when the notebook is already there", () => {
    const list = tree();
    expect(planNotebookMove(list, "a", "a", "before")).toEqual([]);
    expect(planNotebookMove(list, "a", "b", "before")).toEqual([]);
    expect(planNotebookMove(list, "b", "a", "after")).toEqual([]);
    expect(planNotebookMove(list, "a2", "a", "inside")).toEqual([]);
    expect(planNotebookMove(list, "c", null, "inside")).toEqual([]);
  });

  it("renumbers siblings when their orders are equal", () => {
    // Imports can leave equal orders; the sidebar then sorts by name.
    const list = [nb("x", null, 1), nb("y", null, 1), nb("z", null, 1)];
    const plan = planNotebookMove(list, "z", "y", "before")!;
    expect(level(apply(list, plan), null)).toEqual(["x", "z", "y"]);
    // x already has order 1, so it is not rewritten.
    expect(plan.map((c) => c.id).sort()).toEqual(["y", "z"]);
  });

  it("keeps working after many moves into the same gap", () => {
    let list = [nb("a", null, 1), nb("b", null, 2)];
    for (let i = 0; i < 80; i++) {
      list = [...list, nb(`n${i}`, null, 100 + i)];
      list = apply(list, planNotebookMove(list, `n${i}`, "b", "before"));
      const order = level(list, null);
      expect(order[0]).toBe("a");
      expect(order[order.length - 2]).toBe(`n${i}`);
      expect(order[order.length - 1]).toBe("b");
    }
  });
});

describe("planKeyMove", () => {
  it("moves up and down among siblings", () => {
    const list = tree();
    expect(level(apply(list, planKeyMove(list, "b", "up")), null)).toEqual(["b", "a", "c"]);
    expect(level(apply(list, planKeyMove(list, "b", "down")), null)).toEqual(["a", "c", "b"]);
    expect(planKeyMove(list, "a", "up")).toBeNull();
    expect(planKeyMove(list, "c", "down")).toBeNull();
  });

  it("indents into the notebook above and outdents after the parent", () => {
    const list = tree();
    const indented = apply(list, planKeyMove(list, "b", "in"));
    expect(level(indented, "a")).toEqual(["a1", "a2", "b"]);
    expect(planKeyMove(list, "a", "in")).toBeNull();

    const outdented = apply(list, planKeyMove(list, "a1", "out"));
    expect(level(outdented, null)).toEqual(["a", "a1", "b", "c"]);
    expect(level(outdented, "a1")).toEqual(["a1x"]);
    expect(planKeyMove(list, "a", "out")).toBeNull();
  });
});

describe("dropPositionAt", () => {
  it("splits a row into before, inside and after", () => {
    expect(dropPositionAt(2, 32)).toBe("before");
    expect(dropPositionAt(16, 32)).toBe("inside");
    expect(dropPositionAt(30, 32)).toBe("after");
    expect(dropPositionAt(5, 0)).toBe("inside");
  });
});

describe("describePlacement", () => {
  it("names the position and the parent", () => {
    const list = tree();
    expect(describePlacement(list, "b")).toBe("b, 2 of 3 at the top level");
    expect(describePlacement(withChanges(list, planKeyMove(list, "b", "in")!), "b")).toBe("b, 3 of 3 in a");
    expect(describePlacement(list, "missing")).toBe("");
  });
});
