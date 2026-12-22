/** Which notes in a list are selected. Pure, so the click rules are testable without a page. */
export interface Selection {
  ids: ReadonlySet<string>;
  /** The last item clicked: where a Shift+click range starts. */
  anchor: string | null;
}

export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null };

export function toggle(sel: Selection, id: string): Selection {
  const ids = new Set(sel.ids);
  if (!ids.delete(id)) ids.add(id);
  return { ids, anchor: id };
}

/**
 * Selects everything from the anchor to `id` in list order, on top of what is
 * already selected. Without an anchor in the list, selects just `id`.
 */
export function extendTo(sel: Selection, id: string, order: readonly string[]): Selection {
  const to = order.indexOf(id);
  const from = sel.anchor === null ? -1 : order.indexOf(sel.anchor);
  const range = from < 0 ? [id] : order.slice(Math.min(from, to), Math.max(from, to) + 1);
  return { ids: new Set([...sel.ids, ...range]), anchor: from < 0 ? id : sel.anchor };
}

export function selectAll(order: readonly string[]): Selection {
  return { ids: new Set(order), anchor: null };
}
