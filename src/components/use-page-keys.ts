"use client";

import { useLayoutEffect } from "react";

/**
 * Calls `onKey` for keys pressed anywhere on the page. The handler changes
 * together with what is on screen: in an ordinary effect, a key pressed just
 * as the screen changes would still go to the handler for the one before.
 */
export function usePageKeys(onKey: (e: KeyboardEvent) => void): void {
  useLayoutEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKey]);
}
