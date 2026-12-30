"use client";

import Dexie from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { httpFileTransport, syncFiles } from "@/lib/attachments/transfer";
import { cachedUser, fetchMe, logout, onAccountChange, type SessionUser } from "@/lib/auth-client";
import { dropAllDrafts, recoverDrafts } from "@/lib/drafts";
import { signInHref } from "@/lib/links";
import { NookDB, databaseName } from "@/lib/local/db";
import { onLocalChange } from "@/lib/local/repo";
import type { AnyRecord } from "@/lib/model";
import { DEFAULT_NOTE_SORT, isNoteSort, type NoteSort } from "@/lib/note-sort";
import { DEFAULT_LIMITS, type StudyLimits } from "@/lib/srs/queue";
import { SingleFlight } from "@/lib/single-flight";
import { SyncAuthError, httpTransport, syncOnce } from "@/lib/sync/client";
import { displayTitle } from "@/lib/text";
import { useToast } from "./toast";
import { Button, Spinner } from "./ui";

export type SyncState = "idle" | "syncing" | "offline" | "error";

export interface Settings {
  limits: StudyLimits;
  theme: "system" | "light" | "dark";
  /** Order of the notes list. */
  noteSort: NoteSort;
}

interface AppContextValue {
  user: SessionUser;
  db: NookDB;
  sync: {
    state: SyncState;
    lastSyncedAt: number | null;
    pending: number;
    error: string | null;
    syncNow: () => Promise<void>;
  };
  settings: Settings;
  updateSettings: (s: Partial<Settings>) => void;
  signOut: (opts?: { everywhere?: boolean }) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside <AppProvider>");
  return ctx;
}

export function useDb(): NookDB {
  return useApp().db;
}

const SETTINGS_KEY = "nook:settings";

function loadSettings(): Settings {
  const defaults: Settings = { limits: DEFAULT_LIMITS, theme: "system", noteSort: DEFAULT_NOTE_SORT };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return {
      ...defaults,
      ...saved,
      limits: { ...defaults.limits, ...saved.limits },
      theme: localStorage.getItem("nook:theme") ?? saved.theme ?? defaults.theme,
      noteSort: isNoteSort(saved.noteSort) ? saved.noteSort : defaults.noteSort,
    };
  } catch {
    return defaults;
  }
}

export function applyTheme(theme: Settings["theme"]): void {
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

function conflictMessage(copies: string[]): string {
  return copies.length === 1
    ? `A note was changed in the same place on two devices. The other version is in “${copies[0]}”.`
    : `${copies.length} notes were changed in the same place on two devices. The other versions were kept as conflict copies.`;
}

/** Says which items stay on this device because the server does not accept their size. */
function refusedMessage(records: AnyRecord[]): string {
  if (records.length > 1) return `${records.length} items are too long to sync and are only on this device. Shorten them to sync them.`;
  const [r] = records;
  const name = "content" in r ? displayTitle(r.title, r.content) : "front" in r ? r.front : "title" in r ? r.title : "name" in r ? r.name : "";
  const short = name.length > 60 ? `${name.slice(0, 60).trimEnd()}…` : name;
  return `${short ? `“${short}”` : "An item"} is too long to sync and is only on this device. Shorten it to sync it.`;
}

const SYNC_INTERVAL = 60_000;
const SYNC_DEBOUNCE = 1_500;

export function AppProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const notify = useToast();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [db, setDb] = useState<NookDB | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [syncState, setSyncState] = useState<SyncState>("idle");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [flight] = useState(() => new SingleFlight());

  // Resolve the session: server first, cached user when offline.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const remote = await fetchMe();
      if (cancelled) return;
      const resolved = remote === undefined ? cachedUser() : remote;
      if (!resolved) {
        router.replace(signInHref(window.location.pathname + window.location.search));
        return;
      }
      const database = new NookDB(databaseName(resolved.id));
      let last: number | undefined;
      try {
        await database.open();
        await recoverDrafts(database);
        last = (await database.meta.get("lastSyncedAt"))?.value as number | undefined;
      } catch (err) {
        console.error("Could not open the local database", err);
        if (!cancelled) setStorageFailed(true);
        return;
      }
      if (cancelled) return;
      setSettings(loadSettings());
      setLastSyncedAt(last ?? null);
      setDb(database);
      setUser(resolved);
      if (remote === undefined) setSyncState("offline");
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  /** All tabs share one session: follow it when another tab ends it or changes the account. */
  const followSession = useCallback(() => {
    // Loaded afresh for another account, so that nothing of this one stays on screen.
    if (cachedUser()) window.location.replace("/app");
    else router.replace("/login");
  }, [router]);
  useEffect(() => (user ? onAccountChange(user, followSession) : undefined), [user, followSession]);

  const runSync = useCallback(async () => {
    if (!db || !user) return;
    await flight.run(async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setSyncState("offline");
        return;
      }
      setSyncState("syncing");
      try {
        const { conflicts, refused } = await syncOnce(db, httpTransport(user.id));
        if (conflicts.length > 0) notify(conflictMessage(conflicts));
        setLastSyncedAt(Date.now());
        const files = await syncFiles(db, httpFileTransport(user.id));
        const problem = files.error ?? (refused.length > 0 ? refusedMessage(refused) : null);
        setSyncState(problem ? "error" : "idle");
        setSyncError(problem);
      } catch (err) {
        if (err instanceof SyncAuthError) {
          // A tab the browser had put to sleep may not have heard of the change.
          if (cachedUser()?.id !== user.id) return followSession();
          // The session expired or was revoked. Keep local data; ask to sign in.
          setSyncState("error");
          setSyncError("Your session has ended. Sign in again to keep syncing.");
          return;
        }
        const offline = !navigator.onLine || err instanceof TypeError;
        setSyncState(offline ? "offline" : "error");
        setSyncError(offline ? null : (err as Error).message);
      }
    });
  }, [db, user, flight, followSession, notify]);

  // Sync on start, after local edits (debounced), when back online,
  // when the tab becomes visible, and periodically.
  useEffect(() => {
    if (!db) return;
    void runSync();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = onLocalChange(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void runSync(), SYNC_DEBOUNCE);
    });
    const onOnline = () => void runSync();
    const onOffline = () => setSyncState("offline");
    const onVisible = () => {
      if (document.visibilityState === "visible") void runSync();
    };
    const interval = setInterval(() => void runSync(), SYNC_INTERVAL);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      unsubscribe();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [db, runSync]);

  const pending = useLiveQuery(async () => {
    if (!db) return 0;
    const [records, files] = await Promise.all([db.outbox.count(), db.files.where("uploaded").equals(0).count()]);
    return records + files;
  }, [db], 0);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...(prev ?? loadSettings()), ...patch };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      localStorage.setItem("nook:theme", next.theme);
      applyTheme(next.theme);
      return next;
    });
  }, []);

  const signOut = useCallback(
    async (opts?: { everywhere?: boolean }) => {
      if (db) {
        await runSync();
        const name = db.name;
        db.close();
        await Dexie.delete(name);
        dropAllDrafts(db);
      }
      await logout(opts?.everywhere);
      router.replace("/login");
    },
    [db, runSync, router],
  );

  const value = useMemo<AppContextValue | null>(
    () =>
      user && db && settings
        ? {
            user,
            db,
            settings,
            updateSettings,
            signOut,
            sync: { state: syncState, lastSyncedAt, pending, error: syncError, syncNow: runSync },
          }
        : null,
    [user, db, settings, updateSettings, signOut, syncState, lastSyncedAt, pending, syncError, runSync],
  );

  if (storageFailed) {
    return (
      <main className="flex min-h-screen items-center justify-center px-6 text-center">
        <div role="alert">
          <h1 className="text-base font-semibold">Nook could not open its storage</h1>
          <p className="mt-1.5 max-w-sm text-sm text-muted">
            Nook keeps your notes on this device to work offline, and the browser did not allow it. The device may be full, or
            the browser may block storage, for example in a private window.
          </p>
          <Button className="mt-5" variant="primary" onClick={() => window.location.reload()}>
            Try again
          </Button>
        </div>
      </main>
    );
  }

  if (!value) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
