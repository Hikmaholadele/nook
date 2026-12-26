/**
 * Keyboard shortcuts, defined once. The key handlers in the app resolve
 * events through these definitions and the shortcut reference sheet renders
 * them, so the sheet cannot drift from what the keys actually do.
 */
import type { Rating } from "./model";
import type { KeyMove } from "./notebook-move";

/** One way to press a shortcut. */
export interface KeyCombo {
  /** `KeyboardEvent.key`; letters match case-insensitively. */
  key: string;
  /** Requires Ctrl (Windows, Linux) or ⌘ (macOS). */
  mod?: boolean;
  /** `true` requires Shift, `false` forbids it, unset ignores it. */
  shift?: boolean;
  /** Requires Alt (⌥ on macOS). Combos without it never match while Alt is held. */
  alt?: boolean;
}

export type ShortcutScope = "global" | "editor" | "notebooks" | "selection" | "review" | "forms";

export interface Shortcut {
  scope: ShortcutScope;
  description: string;
  combos: readonly KeyCombo[];
}

export const SCOPE_LABELS: Record<ShortcutScope, string> = {
  global: "Anywhere",
  editor: "Note editor",
  notebooks: "Notebook list",
  selection: "Selecting notes",
  review: "Review session",
  forms: "Quick capture and card editor",
};

export const SHORTCUTS = {
  "global.palette": {
    scope: "global",
    description: "Open search and commands",
    combos: [{ key: "k", mod: true }],
  },
  "global.help": {
    scope: "global",
    description: "Show keyboard shortcuts",
    combos: [{ key: "?" }],
  },
  "editor.bold": {
    scope: "editor",
    description: "Bold selection",
    combos: [{ key: "b", mod: true }],
  },
  "editor.italic": {
    scope: "editor",
    description: "Italicise selection",
    combos: [{ key: "i", mod: true }],
  },
  "editor.indent": {
    scope: "editor",
    description: "Indent with two spaces",
    combos: [{ key: "Tab" }],
  },
  "editor.continueList": {
    scope: "editor",
    description: "Continue a list (on an empty item, end it)",
    combos: [{ key: "Enter", shift: false }],
  },
  "notebooks.up": {
    scope: "notebooks",
    description: "Move the focused notebook up",
    combos: [{ key: "ArrowUp", alt: true }],
  },
  "notebooks.down": {
    scope: "notebooks",
    description: "Move the focused notebook down",
    combos: [{ key: "ArrowDown", alt: true }],
  },
  "notebooks.in": {
    scope: "notebooks",
    description: "Move it inside the notebook above",
    combos: [{ key: "ArrowRight", alt: true }],
  },
  "notebooks.out": {
    scope: "notebooks",
    description: "Move it out of its parent notebook",
    combos: [{ key: "ArrowLeft", alt: true }],
  },
  "selection.all": {
    scope: "selection",
    description: "Select every note in the list",
    combos: [{ key: "a", mod: true }],
  },
  "selection.done": {
    scope: "selection",
    description: "Stop selecting",
    combos: [{ key: "Escape" }],
  },
  "review.reveal": {
    scope: "review",
    description: "Show the answer",
    combos: [{ key: " " }, { key: "Enter" }],
  },
  "review.again": {
    scope: "review",
    description: "Rate Again",
    combos: [{ key: "1" }],
  },
  "review.hard": {
    scope: "review",
    description: "Rate Hard",
    combos: [{ key: "2" }],
  },
  "review.good": {
    scope: "review",
    description: "Rate Good (Space and Enter work once the answer shows)",
    combos: [{ key: "3" }, { key: " " }, { key: "Enter" }],
  },
  "review.easy": {
    scope: "review",
    description: "Rate Easy",
    combos: [{ key: "4" }],
  },
  "review.skip": {
    scope: "review",
    description: "Skip the card until tomorrow",
    combos: [{ key: "s" }],
  },
  "review.suspend": {
    scope: "review",
    description: "Suspend the card (resume it from its deck)",
    combos: [{ key: "x" }],
  },
  "review.undo": {
    scope: "review",
    description: "Undo the last answer, skip or suspension",
    combos: [{ key: "z" }],
  },
  "forms.submit": {
    scope: "forms",
    description: "Save (in the card editor, add the card and start another)",
    combos: [{ key: "Enter", mod: true }],
  },
} as const satisfies Record<string, Shortcut>;

export type ShortcutId = keyof typeof SHORTCUTS;

/** The parts of a keyboard event that shortcuts look at. */
export interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export function comboMatches(combo: KeyCombo, e: KeyLike): boolean {
  if (e.altKey !== Boolean(combo.alt)) return false;
  if ((e.metaKey || e.ctrlKey) !== Boolean(combo.mod)) return false;
  if (combo.shift !== undefined && e.shiftKey !== combo.shift) return false;
  return combo.key.length === 1 ? e.key.toLowerCase() === combo.key.toLowerCase() : e.key === combo.key;
}

/** Whether the event presses any of the shortcut's combos. */
export function matchesShortcut(id: ShortcutId, e: KeyLike): boolean {
  return SHORTCUTS[id].combos.some((c) => comboMatches(c, e));
}

/** Shortcuts that act anywhere in the app. */
export function globalShortcut(e: KeyLike, typing: boolean): "global.palette" | "global.help" | null {
  if (matchesShortcut("global.palette", e)) return "global.palette";
  if (!typing && matchesShortcut("global.help", e)) return "global.help";
  return null;
}

export type EditorAction = "bold" | "italic" | "indent" | "continueList";

/** Shortcuts handled by the note editor's text area. */
export function editorShortcut(e: KeyLike): EditorAction | null {
  if (matchesShortcut("editor.bold", e)) return "bold";
  if (matchesShortcut("editor.italic", e)) return "italic";
  if (matchesShortcut("editor.indent", e)) return "indent";
  if (matchesShortcut("editor.continueList", e)) return "continueList";
  return null;
}

const NOTEBOOK_SHORTCUTS: readonly [ShortcutId, KeyMove][] = [
  ["notebooks.up", "up"],
  ["notebooks.down", "down"],
  ["notebooks.in", "in"],
  ["notebooks.out", "out"],
];

/** Shortcuts on a focused notebook in the sidebar. */
export function notebookShortcut(e: KeyLike): KeyMove | null {
  for (const [id, move] of NOTEBOOK_SHORTCUTS) {
    if (matchesShortcut(id, e)) return move;
  }
  return null;
}

/** Shortcuts in the notes list while notes are being selected. */
export function selectionShortcut(e: KeyLike): "all" | "done" | null {
  if (matchesShortcut("selection.all", e)) return "all";
  if (matchesShortcut("selection.done", e)) return "done";
  return null;
}

export type ReviewAction = { type: "reveal" } | { type: "rate"; rating: Rating } | { type: "skip" } | { type: "suspend" } | { type: "undo" };

const RATING_SHORTCUTS: readonly [ShortcutId, Rating][] = [
  ["review.again", 1],
  ["review.hard", 2],
  ["review.good", 3],
  ["review.easy", 4],
];

/** Shortcuts during a review session; `revealed` is whether the answer shows. */
export function reviewShortcut(e: KeyLike, revealed: boolean): ReviewAction | null {
  if (!revealed && matchesShortcut("review.reveal", e)) return { type: "reveal" };
  if (revealed) {
    for (const [id, rating] of RATING_SHORTCUTS) {
      if (matchesShortcut(id, e)) return { type: "rate", rating };
    }
  }
  if (matchesShortcut("review.skip", e)) return { type: "skip" };
  if (matchesShortcut("review.suspend", e)) return { type: "suspend" };
  if (matchesShortcut("review.undo", e)) return { type: "undo" };
  return null;
}

/** Whether keys pressed on this element are text entry rather than commands. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  if (target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return true;
  return false;
}

/** Whether a page-level key handler should leave this event alone. */
export function ignoreForPageShortcuts(target: EventTarget | null): boolean {
  if (isTypingTarget(target)) return true;
  // Keys pressed inside an open dialog belong to the dialog.
  return typeof Element !== "undefined" && target instanceof Element && target.closest("dialog") !== null;
}

const KEY_NAMES: Record<string, string> = {
  " ": "Space",
  Enter: "Enter",
  Tab: "Tab",
  Escape: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

/** The keycaps for one combo, e.g. `["Ctrl", "K"]` or `["⌘", "K"]`. */
export function comboKeys(combo: KeyCombo, mac: boolean): string[] {
  const keys: string[] = [];
  if (combo.mod) keys.push(mac ? "⌘" : "Ctrl");
  if (combo.alt) keys.push(mac ? "⌥" : "Alt");
  if (combo.shift) keys.push("Shift");
  keys.push(KEY_NAMES[combo.key] ?? (combo.key.length === 1 ? combo.key.toUpperCase() : combo.key));
  return keys;
}

/** Short label for a shortcut's first combo, e.g. "Ctrl+K". */
export function shortcutLabel(id: ShortcutId, mac: boolean): string {
  return comboKeys(SHORTCUTS[id].combos[0], mac).join(mac ? "" : "+");
}

export interface ShortcutGroup {
  scope: ShortcutScope;
  label: string;
  items: { id: ShortcutId; description: string; combos: readonly KeyCombo[] }[];
}

/** Every shortcut grouped by where it works, in display order. */
export function shortcutGroups(): ShortcutGroup[] {
  const order: ShortcutScope[] = ["global", "editor", "notebooks", "selection", "review", "forms"];
  const entries = Object.entries(SHORTCUTS) as [ShortcutId, Shortcut][];
  return order.map((scope) => ({
    scope,
    label: SCOPE_LABELS[scope],
    items: entries
      .filter(([, s]) => s.scope === scope)
      .map(([id, s]) => ({ id, description: s.description, combos: s.combos })),
  }));
}

/** Best guess at whether to show macOS key names. */
export function isMacPlatform(nav: { platform?: string; userAgent?: string } | undefined): boolean {
  if (!nav) return false;
  return /mac|iphone|ipad|ipod/i.test(nav.platform || nav.userAgent || "");
}
