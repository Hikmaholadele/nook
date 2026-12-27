import { describe, expect, it } from "vitest";
import {
  SHORTCUTS,
  comboKeys,
  comboMatches,
  editorShortcut,
  globalShortcut,
  isMacPlatform,
  matchesShortcut,
  notebookShortcut,
  reviewShortcut,
  selectionShortcut,
  shortcutGroups,
  shortcutLabel,
  type KeyCombo,
  type KeyLike,
  type ShortcutId,
} from "./shortcuts";

function press(key: string, mods: Partial<Omit<KeyLike, "key">> = {}): KeyLike {
  return { key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods };
}

/** Keyboard events that press a combo: with Ctrl and with ⌘ for mod combos. */
function eventsFor(combo: KeyCombo): KeyLike[] {
  const shiftKey = combo.shift === true;
  const altKey = combo.alt === true;
  if (!combo.mod) return [press(combo.key, { shiftKey, altKey })];
  return [press(combo.key, { ctrlKey: true, shiftKey, altKey }), press(combo.key, { metaKey: true, shiftKey, altKey })];
}

const ids = Object.keys(SHORTCUTS) as ShortcutId[];

describe("shortcut matching", () => {
  it("matches letters case-insensitively and requires the modifier", () => {
    expect(comboMatches({ key: "k", mod: true }, press("K", { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(comboMatches({ key: "k", mod: true }, press("k", { metaKey: true }))).toBe(true);
    expect(comboMatches({ key: "k", mod: true }, press("k"))).toBe(false);
    expect(comboMatches({ key: "z" }, press("z", { ctrlKey: true }))).toBe(false);
  });

  it("requires Alt exactly when the combo asks for it", () => {
    for (const id of ids) {
      for (const combo of SHORTCUTS[id].combos as readonly KeyCombo[]) {
        for (const e of eventsFor(combo)) expect(matchesShortcut(id, { ...e, altKey: !combo.alt })).toBe(false);
      }
    }
    // Option-typed characters on macOS (e.g. ⌥2 = ™) never trigger plain shortcuts.
    expect(matchesShortcut("review.hard", press("2", { altKey: true }))).toBe(false);
  });

  it("honours shift: false", () => {
    expect(matchesShortcut("editor.continueList", press("Enter"))).toBe(true);
    expect(matchesShortcut("editor.continueList", press("Enter", { shiftKey: true }))).toBe(false);
  });

  it("matches named keys exactly", () => {
    expect(comboMatches({ key: "Enter" }, press("enter"))).toBe(false);
    expect(comboMatches({ key: "Tab" }, press("Tab"))).toBe(true);
  });
});

describe("handlers resolve every listed shortcut", () => {
  it("global shortcuts", () => {
    for (const id of ["global.palette", "global.help"] as const) {
      for (const combo of SHORTCUTS[id].combos) {
        for (const e of eventsFor(combo)) expect(globalShortcut(e, false)).toBe(id);
      }
    }
  });

  it("only the palette shortcut works while typing", () => {
    expect(globalShortcut(press("?", { shiftKey: true }), true)).toBeNull();
    expect(globalShortcut(press("k", { ctrlKey: true }), true)).toBe("global.palette");
  });

  it("editor shortcuts", () => {
    const expected = {
      "editor.bold": "bold",
      "editor.italic": "italic",
      "editor.indent": "indent",
      "editor.continueList": "continueList",
    } as const;
    for (const [id, action] of Object.entries(expected) as [keyof typeof expected, string][]) {
      for (const combo of SHORTCUTS[id].combos) {
        for (const e of eventsFor(combo)) expect(editorShortcut(e)).toBe(action);
      }
    }
    expect(editorShortcut(press("b"))).toBeNull();
    expect(editorShortcut(press("Enter", { shiftKey: true }))).toBeNull();
  });

  it("notebook list shortcuts", () => {
    expect(notebookShortcut(press("ArrowUp", { altKey: true }))).toBe("up");
    expect(notebookShortcut(press("ArrowDown", { altKey: true }))).toBe("down");
    expect(notebookShortcut(press("ArrowRight", { altKey: true }))).toBe("in");
    expect(notebookShortcut(press("ArrowLeft", { altKey: true }))).toBe("out");
    // Plain arrows keep moving focus and scrolling.
    expect(notebookShortcut(press("ArrowUp"))).toBeNull();
    expect(notebookShortcut(press("ArrowUp", { altKey: true, ctrlKey: true }))).toBeNull();
    for (const id of ["notebooks.up", "notebooks.down", "notebooks.in", "notebooks.out"] as const) {
      for (const combo of SHORTCUTS[id].combos) for (const e of eventsFor(combo)) expect(notebookShortcut(e)).not.toBeNull();
    }
  });

  it("note selection shortcuts", () => {
    for (const [id, action] of [["selection.all", "all"], ["selection.done", "done"]] as const) {
      for (const combo of SHORTCUTS[id].combos) for (const e of eventsFor(combo)) expect(selectionShortcut(e)).toBe(action);
    }
    expect(selectionShortcut(press("a"))).toBeNull();
  });

  it("review shortcuts before the answer shows", () => {
    for (const combo of SHORTCUTS["review.reveal"].combos) {
      expect(reviewShortcut(press(combo.key), false)).toEqual({ type: "reveal" });
    }
    for (const key of ["1", "2", "3", "4"]) expect(reviewShortcut(press(key), false)).toBeNull();
    expect(reviewShortcut(press("z"), false)).toEqual({ type: "undo" });
  });

  it("review shortcuts once the answer shows", () => {
    const ratings = { "review.again": 1, "review.hard": 2, "review.good": 3, "review.easy": 4 } as const;
    for (const [id, rating] of Object.entries(ratings) as [keyof typeof ratings, number][]) {
      for (const combo of SHORTCUTS[id].combos) {
        expect(reviewShortcut(press(combo.key), true)).toEqual({ type: "rate", rating });
      }
    }
    expect(reviewShortcut(press("Z", { shiftKey: true }), true)).toEqual({ type: "undo" });
    expect(reviewShortcut(press("5"), true)).toBeNull();
  });

  it("review shortcuts that set a card aside, before and after the answer shows", () => {
    for (const revealed of [false, true]) {
      expect(reviewShortcut(press("s"), revealed)).toEqual({ type: "skip" });
      expect(reviewShortcut(press("x"), revealed)).toEqual({ type: "suspend" });
      expect(reviewShortcut(press("s", { ctrlKey: true }), revealed)).toBeNull();
    }
    expect(reviewShortcut(press("1", { metaKey: true }), true)).toBeNull();
  });

  it("form submit", () => {
    for (const e of eventsFor(SHORTCUTS["forms.submit"].combos[0])) {
      expect(matchesShortcut("forms.submit", e)).toBe(true);
    }
    expect(matchesShortcut("forms.submit", press("Enter"))).toBe(false);
  });
});

describe("shortcut reference", () => {
  it("groups every shortcut exactly once, in display order", () => {
    const groups = shortcutGroups();
    expect(groups.map((g) => g.scope)).toEqual(["global", "editor", "notebooks", "selection", "review", "forms"]);
    const listed = groups.flatMap((g) => g.items.map((i) => i.id));
    expect(listed.sort()).toEqual([...ids].sort());
    for (const g of groups) expect(g.items.length).toBeGreaterThan(0);
  });

  it("has no two shortcuts in the same scope sharing a combo, except reveal and Good", () => {
    const allowed = new Set(["review.good|review.reveal"]);
    for (const a of ids) {
      for (const b of ids) {
        if (a >= b || SHORTCUTS[a].scope !== SHORTCUTS[b].scope) continue;
        const clash = SHORTCUTS[a].combos.some((ca) =>
          SHORTCUTS[b].combos.some((cb) => eventsFor(ca).some((e) => comboMatches(cb, e))),
        );
        if (clash) expect(allowed.has(`${a}|${b}`)).toBe(true);
      }
    }
  });

  it("names keys for each platform", () => {
    expect(comboKeys({ key: "k", mod: true }, false)).toEqual(["Ctrl", "K"]);
    expect(comboKeys({ key: "k", mod: true }, true)).toEqual(["⌘", "K"]);
    expect(comboKeys({ key: " " }, false)).toEqual(["Space"]);
    expect(comboKeys({ key: "Enter", mod: true, shift: true }, false)).toEqual(["Ctrl", "Shift", "Enter"]);
    expect(shortcutLabel("global.palette", false)).toBe("Ctrl+K");
    expect(shortcutLabel("global.palette", true)).toBe("⌘K");
    expect(shortcutLabel("forms.submit", false)).toBe("Ctrl+Enter");
    expect(comboKeys({ key: "ArrowUp", alt: true }, false)).toEqual(["Alt", "↑"]);
    expect(comboKeys({ key: "ArrowUp", alt: true }, true)).toEqual(["⌥", "↑"]);
  });

  it("detects Apple platforms", () => {
    expect(isMacPlatform({ platform: "MacIntel" })).toBe(true);
    expect(isMacPlatform({ platform: "", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)" })).toBe(true);
    expect(isMacPlatform({ platform: "Win32" })).toBe(false);
    expect(isMacPlatform({ platform: "Linux x86_64" })).toBe(false);
    expect(isMacPlatform(undefined)).toBe(false);
  });
});
