"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { useMemo, useState } from "react";
import { ArrowRight, Bookmark, Brain, Flame, FileText, Pin, Sparkles } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { BarChart } from "@/components/bar-chart";
import { useStudyData } from "@/components/study/use-study-data";
import { Button, Card, Textarea } from "@/components/ui";
import { useNow } from "@/components/use-now";
import { useMacKeys } from "@/components/shortcut-sheet";
import { createNote } from "@/lib/actions";
import { matchesShortcut, shortcutLabel } from "@/lib/shortcuts";
import { studyQueue } from "@/lib/srs/deck-options";
import { computeStats } from "@/lib/srs/queue";
import { displayTitle, excerpt, relativeTime } from "@/lib/text";

function greeting(hour: number) {
  if (hour < 5) return "Working late";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function Dashboard() {
  const { db, user, settings } = useApp();
  const router = useRouter();
  const now = useNow();
  const [capture, setCapture] = useState("");
  const mac = useMacKeys();
  const { decks, cards, logs } = useStudyData();

  const notes = useLiveQuery(
    () => db.notes.filter((n) => n.deletedAt === null && !n.archived).toArray(),
    [db],
  );
  const unread = useLiveQuery(
    () => db.bookmarks.filter((b) => b.deletedAt === null && !b.read).reverse().sortBy("createdAt"),
    [db],
  );

  const recent = useMemo(() => [...(notes ?? [])].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6), [notes]);
  const pinned = useMemo(() => (notes ?? []).filter((n) => n.pinned).slice(0, 4), [notes]);
  const queue = useMemo(
    () => studyQueue(decks, cards, logs, now, settings.limits),
    [decks, cards, logs, now, settings.limits],
  );
  const stats = useMemo(() => computeStats(cards, logs, now, 14), [cards, logs, now]);
  const due = queue.counts.new + queue.counts.learning + queue.counts.review;
  const firstName = user.name.split(" ")[0];

  async function saveCapture() {
    const text = capture.trim();
    if (!text) return;
    const [first, ...rest] = text.split("\n");
    const note = await createNote(db, {
      title: first.length <= 80 && rest.length > 0 ? first : "",
      content: first.length <= 80 && rest.length > 0 ? rest.join("\n").trim() : text,
    });
    setCapture("");
    router.push(`/app/notes?id=${note.id}`);
  }

  const isEmpty = notes !== undefined && notes.length === 0 && cards.length === 0;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
      <h1 className="font-serif text-3xl tracking-tight sm:text-4xl">
        {greeting(new Date(now).getHours())}, {firstName}.
      </h1>
      <p className="mt-1 text-sm text-muted">
        {new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
      </p>

      <div className="mt-8 grid gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <label htmlFor="capture" className="text-sm font-semibold">
            Quick capture
          </label>
          <Textarea
            id="capture"
            value={capture}
            onChange={(e) => setCapture(e.target.value)}
            onKeyDown={(e) => {
              if (matchesShortcut("forms.submit", e)) {
                e.preventDefault();
                void saveCapture();
              }
            }}
            rows={3}
            placeholder="Jot down a thought. The first line becomes the title."
            className="mt-2 resize-none border-0 bg-surface-2 focus:ring-0"
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs text-muted">{shortcutLabel("forms.submit", mac)} to save</span>
            <Button size="sm" variant="primary" disabled={!capture.trim()} onClick={() => void saveCapture()}>
              Save note
            </Button>
          </div>
        </Card>

        <Card className="flex flex-col p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Today&apos;s review</h2>
            <span className="inline-flex items-center gap-1 text-xs text-muted" title="Day streak">
              <Flame size={14} className={stats.streak > 0 ? "text-warning" : ""} /> <span className="sr-only">Day streak: </span>
              {stats.streak}
            </span>
          </div>
          <p className="mt-3 text-4xl font-semibold tabular-nums">{due}</p>
          <p className="text-sm text-muted">card{due === 1 ? "" : "s"} due</p>
          <div className="mt-auto pt-4">
            {due > 0 ? (
              <Link
                href="/app/study/review"
                className="flex h-10 items-center justify-center gap-2 rounded-lg bg-accent text-sm font-medium text-accent-fg hover:bg-accent-hover"
              >
                <Brain size={16} /> Start studying
              </Link>
            ) : (
              <Link href="/app/study" className="flex h-10 items-center justify-center rounded-lg border border-border text-sm hover:bg-surface-2">
                {cards.length ? "All caught up" : "Set up flashcards"}
              </Link>
            )}
          </div>
        </Card>
      </div>

      {isEmpty && (
        <Card className="mt-4 flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
          <div className="rounded-xl bg-accent-soft p-3 text-accent">
            <Sparkles size={22} />
          </div>
          <div className="flex-1">
            <h2 className="font-semibold">Welcome to Nook</h2>
            <p className="mt-1 text-sm text-muted">
              Write a note, organise it into notebooks, and add lines like <code className="rounded bg-surface-2 px-1">term :: definition</code>.
              Then use “Make flashcards” in the note to start reviewing.
            </p>
          </div>
          <Button variant="primary" onClick={() => void createNote(db, { title: "My first note", content: "Nook :: A calm place for everything I learn\n\n" }).then((n) => router.push(`/app/notes?id=${n.id}`))}>
            Write your first note
          </Button>
        </Card>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-3">
        <section className="lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Recent notes</h2>
            <Link href="/app/notes" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
              All notes <ArrowRight size={14} />
            </Link>
          </div>
          {recent.length === 0 ? (
            <p className="text-sm text-muted">Your latest notes will show up here.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {recent.map((n) => (
                <li key={n.id}>
                  <Link href={`/app/notes?id=${n.id}`} className="block h-full rounded-xl border border-border bg-surface p-4 transition-colors hover:border-accent/50">
                    <div className="flex items-center gap-1.5">
                      <FileText size={14} className="shrink-0 text-muted" />
                      <p className="truncate text-sm font-medium">{displayTitle(n.title, n.content)}</p>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted">{excerpt(n.content, 120) || "Empty note"}</p>
                    <p className="mt-2 text-[11px] text-muted">{relativeTime(n.updatedAt, now)}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-8">
          {pinned.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">Pinned</h2>
              <ul className="space-y-1">
                {pinned.map((n) => (
                  <li key={n.id}>
                    <Link href={`/app/notes?id=${n.id}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                      <Pin size={13} className="text-accent" />
                      <span className="truncate">{displayTitle(n.title, n.content)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Reading list</h2>
              <Link href="/app/bookmarks" className="text-sm text-accent hover:underline">
                All
              </Link>
            </div>
            {!unread || unread.length === 0 ? (
              <p className="text-sm text-muted">Nothing waiting. Save links from the Saved tab.</p>
            ) : (
              <ul className="space-y-1">
                {unread.slice(0, 4).map((b) => (
                  <li key={b.id}>
                    <Link href={`/app/bookmarks?id=${b.id}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                      <Bookmark size={13} className="shrink-0 text-muted" />
                      <span className="truncate">{b.title}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {logs.length > 0 && (
            <section>
              <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted">Last 14 days</h2>
              <BarChart
                label="Reviews per day, last 14 days"
                height={64}
                highlightLast
                data={stats.history.map((h) => ({
                  key: h.day,
                  label: new Date(`${h.day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
                  value: h.count,
                }))}
                valueLabel={(v) => `${v} review${v === 1 ? "" : "s"}`}
              />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
