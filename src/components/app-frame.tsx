"use client";

import type { ReactNode } from "react";
import { AppProvider } from "./app-provider";
import { AppShell } from "./app-shell";
import { SearchProvider } from "./search-provider";
import { StorageErrors } from "./storage-errors";
import { ToastProvider } from "./toast";

/** Client-side frame for the signed-in app: session, local database, search and chrome. */
export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <StorageErrors />
      <AppProvider>
        <SearchProvider>
          <AppShell>{children}</AppShell>
        </SearchProvider>
      </AppProvider>
    </ToastProvider>
  );
}
