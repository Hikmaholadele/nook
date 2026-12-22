"use client";

import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { EMPTY_SELECTION, extendTo, selectAll, toggle, type Selection } from "@/lib/selection";
import { ignoreForPageShortcuts, selectionShortcut } from "@/lib/shortcuts";

/**
 * Selecting several items in a list. A selection belongs to the list it was
 * started in (`listKey`): showing another list ends it. `order` holds the
 * ids listed now; items that have left the list are no longer selected.
 */
export function useSelection(listKey: string, order: string[]) {
  const [state, setState] = useState<{ list: string; selection: Selection } | null>(null);
  const selection = state?.list === listKey ? state.selection : null;
  const set = (next: Selection) => setState({ list: listKey, selection: next });

  return {
    active: selection !== null,
    has: (id: string) => selection?.ids.has(id) ?? false,
    start: () => set(EMPTY_SELECTION),
    stop: () => setState(null),
    all: () => set(selectAll(order)),
    none: () => set(EMPTY_SELECTION),

    /** Handles a click that selects. Returns false for a plain click that should open the item. */
    click(e: MouseEvent, id: string, openId: string | null): boolean {
      if (e.shiftKey) set(extendTo(selection ?? { ids: new Set(), anchor: openId }, id, order));
      else if (selection || e.metaKey || e.ctrlKey) set(toggle(selection ?? EMPTY_SELECTION, id));
      else return false;
      return true;
    },

    /** Keyboard shortcuts while selecting. `stop` ends the selection. */
    keyDown(e: KeyboardEvent, stop: () => void): void {
      if (!selection || ignoreForPageShortcuts(e.target)) return;
      const action = selectionShortcut(e);
      if (!action) return;
      e.preventDefault();
      if (action === "all") set(selectAll(order));
      else stop();
    },
  };
}
