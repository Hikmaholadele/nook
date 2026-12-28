"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bookmark,
  Brain,
  CloudCheck,
  CloudOff,
  FileText,
  Home,
  Plus,
  RefreshCw,
  Search,
  Settings,
  TriangleAlert,
} from "lucide-react";
import { createNote } from "@/lib/actions";
import { relativeTime } from "@/lib/text";
import { useApp } from "./app-provider";
import { globalShortcut, ignoreForPageShortcuts, shortcutLabel } from "@/lib/shortcuts";
import { CommandPalette } from "./command-palette";
import { LogoMark } from "./logo";
import { ShortcutSheet, useMacKeys } from "./shortcut-sheet";
import { cn } from "./ui";

const NAV = [
  { href: "/app", label: "Home", icon: Home },
  { href: "/app/notes", label: "Notes", icon: FileText },
  { href: "/app/study", label: "Study", icon: Brain },
  { href: "/app/bookmarks", label: "Saved", icon: Bookmark },
  { href: "/app/search", label: "Search", icon: Search },
];

function isActive(pathname: string, href: string) {
  return href === "/app" ? pathname === "/app" : pathname.startsWith(href);
}

export function SyncIndicator({ compact }: { compact?: boolean }) {
  const { sync } = useApp();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  let icon = <RefreshCw size={14} className={cn(sync.state === "syncing" && "animate-spin")} />;
  if (sync.state === "idle" && sync.pending === 0 && sync.lastSyncedAt) icon = <CloudCheck size={14} />;
  /** For the phone header. The full text is still the button's name there. */
  let short = sync.state === "syncing" ? "Syncing" : sync.lastSyncedAt ? "Synced" : "Not synced";
  let label =
    sync.state === "syncing"
      ? "Syncing…"
      : sync.lastSyncedAt
        ? `Synced ${relativeTime(sync.lastSyncedAt)}`
        : "Not synced yet";
  if (sync.state === "offline") {
    icon = <CloudOff size={14} />;
    short = "Offline";
    label = sync.pending ? `Offline · ${sync.pending} change${sync.pending === 1 ? "" : "s"} waiting` : "Offline";
  } else if (sync.state === "error") {
    icon = <TriangleAlert size={14} className="text-warning" />;
    label = sync.error ?? "Sync problem";
    short = "Sync problem";
  } else if (sync.pending > 0 && sync.state === "idle") {
    label = `${sync.pending} change${sync.pending === 1 ? "" : "s"} to sync`;
    short = `${sync.pending} change${sync.pending === 1 ? "" : "s"}`;
  }

  return (
    <button
      type="button"
      onClick={() => void sync.syncNow()}
      title={sync.error ?? "Sync now"}
      aria-label={compact ? (label.startsWith(short) ? label : `${short}: ${label}`) : undefined}
      className={cn(
        "flex items-center gap-2 rounded-lg text-xs text-muted hover:text-fg [&>svg]:shrink-0",
        compact ? "p-2" : "w-full px-3 py-2 text-left",
      )}
    >
      {icon}
      <span className="truncate">{compact ? short : label}</span>
    </button>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { db, user } = useApp();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const mac = useMacKeys();
  const main = useRef<HTMLElement>(null);

  async function newNote() {
    const note = await createNote(db);
    router.push(`/app/notes?id=${note.id}`);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const shortcut = globalShortcut(e, ignoreForPageShortcuts(e.target));
      if (shortcut === "global.palette") {
        e.preventDefault();
        setShortcutsOpen(false);
        setPaletteOpen((o) => !o);
      } else if (shortcut === "global.help") {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex min-h-screen">
      <a
        href="#content"
        onClick={(e) => {
          e.preventDefault(); // focus only, so the address keeps pointing at the screen
          main.current?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-fg"
      >
        Skip to content
      </a>
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-surface md:flex">
        <Link href="/app" className="flex items-center gap-2 px-5 py-5 font-semibold tracking-tight">
          <LogoMark size={26} /> Nook
        </Link>
        <div className="px-3">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="mb-2 flex w-full items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2 text-sm text-muted hover:text-fg"
          >
            <Search size={15} />
            <span className="flex-1 text-left">Search</span>
            <kbd className="rounded border border-border px-1.5 text-[10px] font-medium">{shortcutLabel("global.palette", mac)}</kbd>
          </button>
          <button
            type="button"
            onClick={() => void newNote()}
            className="mb-4 flex w-full items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-accent-fg hover:bg-accent-hover"
          >
            <Plus size={16} /> New note
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 px-3" aria-label="Main">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={isActive(pathname, href) ? "page" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                isActive(pathname, href) ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              <Icon size={17} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="space-y-1 border-t border-border p-3">
          <SyncIndicator />
          <Link
            href="/app/settings"
            aria-current={isActive(pathname, "/app/settings") ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm",
              isActive(pathname, "/app/settings") ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            <Settings size={16} />
            <span className="truncate">{user.name}</span>
          </Link>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col pb-16 md:pb-0">
        {/* Mobile header */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-border bg-surface/90 px-4 py-2.5 backdrop-blur md:hidden">
          <Link href="/app" className="flex items-center gap-2 font-semibold">
            <LogoMark size={24} /> Nook
          </Link>
          <div className="flex items-center gap-1">
            <SyncIndicator compact />
            <Link href="/app/settings" className="flex items-center gap-2 p-2 text-xs text-muted">
              <Settings size={16} /> Settings
            </Link>
          </div>
        </header>

        <main ref={main} id="content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">{children}</main>
      </div>

      {/* Mobile bottom nav */}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        {NAV.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(pathname, href) ? "page" : undefined}
            className={cn(
              "flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium",
              isActive(pathname, href) ? "text-accent" : "text-muted",
            )}
          >
            <Icon size={20} />
            {label}
          </Link>
        ))}
      </nav>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNewNote={newNote}
        onShowShortcuts={() => setShortcutsOpen(true)}
      />
      <ShortcutSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
