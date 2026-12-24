"use client";

import { useEffect, useRef, type FocusEvent, type RefObject } from "react";

/**
 * Keeps keyboard focus in a list when the item being used goes away (deleted,
 * or filtered out by the change just made). Without this the browser drops
 * focus, and a screen reader starts again at the top of the page.
 *
 * Give the `<ul>` the returned `list` ref and spread `listProps` on it. Focus moves to the item that took the old
 * one's place, or to `fallback` when the list is empty.
 */
export function useListFocus(fallback: RefObject<HTMLElement | null>) {
  const list = useRef<HTMLUListElement>(null);
  const last = useRef<{ element: Element; index: number } | null>(null);

  // After every render: any of them may be the one that removed the item.
  useEffect(() => {
    const lost = last.current;
    if (!lost || lost.element.isConnected || document.activeElement !== document.body) return;
    last.current = null;
    const items = list.current?.children ?? [];
    const item = items[Math.min(lost.index, items.length - 1)];
    (item?.querySelector<HTMLElement>("button, a[href]") ?? fallback.current)?.focus();
  });

  const listProps = {
    onFocus(e: FocusEvent<HTMLUListElement>) {
      const index = [...e.currentTarget.children].findIndex((li) => li.contains(e.target));
      last.current = { element: e.target, index };
    },
    onBlur(e: FocusEvent<HTMLUListElement>) {
      const to = e.relatedTarget;
      // A dialog opened from the item may be what removes it, so remember it until then.
      if (!(to instanceof Element && to.closest("dialog"))) last.current = null;
    },
  };
  return { list, listProps };
}
