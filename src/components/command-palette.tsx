"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Brain, FileText, Keyboard, Plus, Search } from "lucide-react";
import { hitHref } from "@/lib/links";
import { useSearch } from "./search-provider";
import { cn } from "./ui";

interface Item {
  key: string;
  label: string;
  hint?: string;
  icon: typeof FileText;
  run: () => void;
}

const KIND_ICON = { note: FileText, bookmark: Bookmark, card: Brain };

export function CommandPalette({
  open,
  onClose,
  onNewNote,
  onShowShortcuts,
}: {
  open: boolean;
  onClose: () => void;
  onNewNote: () => void;
  onShowShortcuts: () => void;
}) {
  const router = useRouter();
  const { index, version } = useSearch();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      setQuery("");
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
    if (!open && d.open) d.close();
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const go = (href: string) => () => {
      onClose();
      router.push(href);
    };
    const actions: Item[] = [
      { key: "new", label: "New note", icon: Plus, run: () => { onClose(); onNewNote(); } },
      { key: "study", label: "Study due cards", icon: Brain, run: go("/app/study/review") },
      { key: "bookmark", label: "Save a link", icon: Bookmark, run: go("/app/bookmarks?new=1") },
      {
        key: "shortcuts",
        label: "Keyboard shortcuts",
        hint: "Press ? anywhere outside a text field",
        icon: Keyboard,
        run: () => {
          onClose();
          onShowShortcuts();
        },
      },
    ];
    const q = query.trim();
    if (!q) return actions;
    void version;
    const hits = index.search(q, {}, 8).map<Item>((h) => ({
      key: `${h.kind}:${h.id}`,
      label: h.title,
      hint: h.snippet,
      icon: KIND_ICON[h.kind],
      run: go(hitHref(h)),
    }));
    return [
      ...hits,
      { key: "all", label: `Search everything for “${q}”`, icon: Search, run: go(`/app/search?q=${encodeURIComponent(q)}`) },
      ...actions.filter((a) => a.label.toLowerCase().includes(q.toLowerCase())),
    ];
  }, [query, index, version, router, onClose, onNewNote, onShowShortcuts]);

  const clamped = Math.min(active, Math.max(0, items.length - 1));
  const activeKey = items[clamped]?.key;

  // Focus stays in the text field, so the browser does not scroll to the chosen item by itself.
  useEffect(() => {
    if (open && activeKey) document.getElementById(`palette-${activeKey}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeKey]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => e.target === dialogRef.current && onClose()}
      className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-xl rounded-2xl border border-border bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/40"
      aria-label="Search and commands"
    >
      <div className="flex items-center gap-3 border-b border-border px-4">
        <Search size={18} className="text-muted" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, items.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              items[clamped]?.run();
            }
          }}
          placeholder="Search notes, cards and links, or type a command"
          className="h-14 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
          role="combobox"
          aria-label="Search and commands"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={activeKey ? `palette-${activeKey}` : undefined}
        />
      </div>
      <ul id="palette-list" role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-2">
        {items.map((item, i) => {
          const Icon = item.icon;
          return (
            <li
              key={item.key}
              id={`palette-${item.key}`}
              role="option"
              aria-selected={i === clamped}
              onMouseEnter={() => setActive(i)}
              onClick={item.run}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5",
                i === clamped && "bg-surface-2",
              )}
            >
              <Icon size={16} className="mt-0.5 shrink-0 text-muted" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{item.label}</p>
                {item.hint && <p className="truncate text-xs text-muted">{item.hint}</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </dialog>
  );
}
