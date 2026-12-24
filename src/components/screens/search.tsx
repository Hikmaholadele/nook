"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, Suspense, useEffect, useMemo, useState } from "react";
import { Bookmark, Brain, FileText, Search } from "lucide-react";
import { useNotesData } from "@/components/notes/use-notes-data";
import { useSearch } from "@/components/search-provider";
import { EmptyState, Input, Spinner, cn } from "@/components/ui";
import { hitHref } from "@/lib/links";
import type { SearchKind } from "@/lib/search/index";
import { relativeTime } from "@/lib/text";

export function SearchScreen() {
  return (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
      <SearchView />
    </Suspense>
  );
}

const KIND_META: Record<SearchKind, { label: string; icon: typeof FileText }> = {
  note: { label: "Notes", icon: FileText },
  bookmark: { label: "Saved", icon: Bookmark },
  card: { label: "Cards", icon: Brain },
};

const countResults = (n: number) => (n === 0 ? "No results" : `${n} result${n === 1 ? "" : "s"}`);

/** Wraps matched terms in <mark>. */
function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length);
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "gi"));
  const lower = new Set(terms.map((t) => t.toLowerCase()));
  return (
    <>
      {parts.map((p, i) => (lower.has(p.toLowerCase()) ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}
    </>
  );
}

function SearchView() {
  const params = useSearchParams();
  const router = useRouter();
  const { index, version, ready } = useSearch();
  const data = useNotesData();
  const urlQuery = params.get("q") ?? "";
  const [query, setQuery] = useState(urlQuery);
  /** The last query seen in the URL, and the last one put there from the box. */
  const [seen, setSeen] = useState(urlQuery);
  const [written, setWritten] = useState(urlQuery);
  const [kind, setKind] = useState<SearchKind | "all">("all");
  const [notebookId, setNotebookId] = useState("");
  const [tag, setTag] = useState("");

  // Follow a link to another search, also when this screen is already open.
  if (urlQuery !== seen) {
    setSeen(urlQuery);
    if (urlQuery !== written) {
      setWritten(urlQuery);
      setQuery(urlQuery);
    }
  }

  // Keep the URL shareable without adding history entries on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      const q = query.trim();
      setWritten(q);
      router.replace(q ? `/app/search?q=${encodeURIComponent(q)}` : "/app/search", { scroll: false });
    }, 300);
    return () => clearTimeout(t);
  }, [query, router]);

  const hits = useMemo(() => {
    void version;
    return index.search(query, {
      kinds: kind === "all" ? undefined : [kind],
      notebookId: notebookId || undefined,
      tag: tag || undefined,
    });
  }, [index, version, query, kind, notebookId, tag]);

  const suggestions = useMemo(() => {
    void version;
    return hits.length === 0 && query.trim() ? index.suggest(query) : [];
  }, [hits.length, index, version, query]);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-8 sm:py-10">
      <h1 className="sr-only">Search</h1>
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search notes, saved links and flashcards"
          aria-label="Search"
          className="h-12 pl-11 text-base"
          type="search"
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(["all", "note", "bookmark", "card"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            aria-pressed={kind === k}
            className={cn(
              "rounded-full border px-3 py-1 text-sm",
              kind === k ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:text-fg",
            )}
          >
            {k === "all" ? "Everything" : KIND_META[k].label}
          </button>
        ))}
        <select
          value={notebookId}
          onChange={(e) => setNotebookId(e.target.value)}
          aria-label="Notebook"
          className="h-8 rounded-full border border-border bg-surface px-3 text-sm text-muted"
        >
          <option value="">Any notebook</option>
          {data.notebooks.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
        </select>
        {data.tags.length > 0 && (
          <select
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            aria-label="Tag"
            className="h-8 rounded-full border border-border bg-surface px-3 text-sm text-muted"
          >
            <option value="">Any tag</option>
            {data.tags.map((t) => (
              <option key={t.id} value={t.name}>
                #{t.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Always on the page: screen readers only announce changes to text that was already there. */}
      <p role="status" className="sr-only">
        {ready && query.trim() ? countResults(hits.length) : ""}
      </p>

      {!ready ? (
        <div className="flex justify-center p-10">
          <Spinner />
        </div>
      ) : !query.trim() ? (
        <EmptyState icon={<Search size={22} />} title="Search everything">
          Matches words anywhere in your notes, links and cards. Partial words and small typos work too.
        </EmptyState>
      ) : hits.length === 0 ? (
        <EmptyState icon={<Search size={22} />} title={`No results for “${query.trim()}”`}>
          {suggestions.length > 0 ? (
            <>
              Did you mean{" "}
              {suggestions.map((s, i) => (
                <Fragment key={s}>
                  {i > 0 && ", "}
                  <button type="button" className="text-accent hover:underline" onClick={() => setQuery(s)}>
                    {s}
                  </button>
                </Fragment>
              ))}
              ?
            </>
          ) : (
            "Try fewer or different words, or clear the filters."
          )}
        </EmptyState>
      ) : (
        <>
          <p className="mt-5 text-xs text-muted" aria-hidden="true">
            {countResults(hits.length)}
          </p>
          <ul className="mt-2 space-y-2">
            {hits.map((h) => {
              const Icon = KIND_META[h.kind].icon;
              return (
                <li key={`${h.kind}:${h.id}`}>
                  <Link href={hitHref(h)} className="block rounded-xl border border-border bg-surface p-4 transition-colors hover:border-accent/50">
                    <div className="flex items-center gap-2">
                      <Icon size={14} className="shrink-0 text-muted" />
                      <p className="truncate font-medium">
                        <Highlight text={h.title} terms={h.terms} />
                      </p>
                      <span className="ml-auto shrink-0 text-[11px] text-muted">{relativeTime(h.updatedAt)}</span>
                    </div>
                    {h.snippet && (
                      <p className="mt-1.5 line-clamp-2 text-sm text-muted">
                        <Highlight text={h.snippet} terms={h.terms} />
                      </p>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
