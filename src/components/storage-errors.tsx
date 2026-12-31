"use client";

import Dexie from "dexie";
import { useEffect } from "react";
import { reportInDialog, STORAGE_FAILED } from "@/lib/storage-errors";
import { useToast } from "./toast";

/** The local database refused something. Being closed is not a problem: that is what signing out does. */
function isStorageError(err: unknown): boolean {
  return err instanceof Dexie.DexieError && err.name !== "DatabaseClosedError";
}

/**
 * Reports changes the device could not store, for example because it is full.
 * Buttons and forms start a change and do not wait for it, so a failure that
 * nothing handles ends up here instead of passing without a word.
 */
export function StorageErrors() {
  const notify = useToast();
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      if (!isStorageError(e.reason)) return;
      e.preventDefault(); // reported here
      console.error("Could not save on this device", e.reason);
      if (!reportInDialog()) notify(STORAGE_FAILED, { tone: "error" });
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, [notify]);
  return null;
}
