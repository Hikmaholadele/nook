"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { Brain, Flame, Layers, Plus, Target, Trash2, Zap } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { BarChart } from "@/components/bar-chart";
import { ActivityHeatmap } from "@/components/study/activity-heatmap";
import { DeckRetention } from "@/components/study/deck-retention";
import { SwipeToDelete } from "@/components/swipe-to-delete";
import { useStudyData } from "@/components/study/use-study-data";
import { useToast } from "@/components/toast";
import { Button, Card, EmptyState, Input, Modal, Spinner, Textarea } from "@/components/ui";
import { useListFocus } from "@/components/use-list-focus";
import { useNow } from "@/components/use-now";
import { createDeck, deleteDeck } from "@/lib/actions";
import type { Deck } from "@/lib/model";
import { studyQueue } from "@/lib/srs/deck-options";
import { computeStats } from "@/lib/srs/queue";

const cardCount = (n: number) => `${n} card${n === 1 ? "" : "s"}`;

export function StudyScreen() {
  const { db, settings } = useApp();
  const { decks, cards, logs, deckOf, loaded } = useStudyData();
  const now = useNow();
  const notify = useToast();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Deck | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { list, listProps } = useListFocus(heading);

  const stats = useMemo(() => computeStats(cards, logs, now, 30), [cards, logs, now]);
  const overall = useMemo(
    () => studyQueue(decks, cards, logs, now, settings.limits),
    [decks, cards, logs, now, settings.limits],
  );
  const perDeck = useMemo(
    () =>
      new Map(
        decks.map((d) => [
          d.id,
          {
            queue: studyQueue(decks, cards, logs, now, settings.limits, d.id),
            total: cards.filter((c) => c.deckId === d.id).length,
          },
        ]),
      ),
    [decks, cards, logs, now, settings.limits],
  );
  const due = overall.counts.learning + overall.counts.review + overall.counts.new;

  if (!loaded) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const tiles = [
    { icon: Target, label: "Due today", value: String(due) },
    { icon: Flame, label: "Day streak", value: String(stats.streak) },
    { icon: Zap, label: "Reviewed today", value: String(stats.reviewsToday) },
    {
      icon: Brain,
      label: "Retention (30 days)",
      value: stats.retention30d === null ? "–" : `${Math.round(stats.retention30d * 100)}%`,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl tracking-tight">Study</h1>
          <p className="mt-1 text-sm text-muted">Short daily reviews beat long cramming sessions.</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setCreating(true)}>
            <Plus size={16} /> New deck
          </Button>
          {due > 0 && (
            <Link
              href="/app/study/review"
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg shadow-sm hover:bg-accent-hover"
            >
              <Brain size={16} /> Study {due} card{due === 1 ? "" : "s"}
            </Link>
          )}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(({ icon: Icon, label, value }) => (
          <Card key={label} className="p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-muted">
              <Icon size={14} /> {label}
            </div>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
          </Card>
        ))}
      </div>

      <section className="mt-8">
        <h2 ref={heading} tabIndex={-1} className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted outline-none">Decks</h2>
        {decks.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Layers size={22} />}
              title="No decks yet"
              action={
                <Button variant="primary" onClick={() => setCreating(true)}>
                  <Plus size={16} /> Create a deck
                </Button>
              }
            >
              Create a deck and add cards, or open any note and use “Make flashcards” to turn{" "}
              <code className="rounded bg-surface-2 px-1">Question :: Answer</code> lines into cards.
            </EmptyState>
          </Card>
        ) : (
          <ul ref={list} {...listProps} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {decks.map((d) => {
              const info = perDeck.get(d.id)!;
              const c = info.queue.counts;
              const deckDue = c.new + c.learning + c.review;
              return (
                <li key={d.id}>
                  <SwipeToDelete label={`Delete ${d.name}`} onDelete={() => setDeleting(d)}>
                    <Card className="flex h-full flex-col p-4">
                      <div className="flex items-start justify-between gap-3">
                        <Link href={`/app/study/deck?id=${d.id}`} className="min-w-0 hover:underline">
                          <h3 className="truncate font-semibold">{d.name}</h3>
                        </Link>
                        <span className="shrink-0 text-xs text-muted">{cardCount(info.total)}</span>
                      </div>
                      {d.description && <p className="mt-1 line-clamp-2 text-sm text-muted">{d.description}</p>}
                      <div className="mt-3 flex gap-4 text-xs">
                        <span title="New cards available today">
                          <span className="font-semibold text-fg">{c.new}</span> <span className="text-muted">new</span>
                        </span>
                        <span title="Cards in learning steps">
                          <span className="font-semibold text-fg">{c.learning}</span> <span className="text-muted">learning</span>
                        </span>
                        <span title="Reviews due">
                          <span className="font-semibold text-fg">{c.review}</span> <span className="text-muted">due</span>
                        </span>
                      </div>
                      <div className="mt-4 flex gap-2">
                        {deckDue === 0 ? (
                          <span className="inline-flex h-8 items-center rounded-lg border border-dashed border-border px-3 text-sm text-muted">
                            All done
                          </span>
                        ) : (
                          <Link
                            href={`/app/study/review?deck=${d.id}`}
                            aria-label={`Study ${d.name}`}
                            className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-sm font-medium text-accent-fg hover:bg-accent-hover"
                          >
                            Study
                          </Link>
                        )}
                        <Link
                          href={`/app/study/deck?id=${d.id}`}
                          aria-label={`Cards in ${d.name}`}
                          className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm hover:bg-surface-2"
                        >
                          Cards
                        </Link>
                        {/* On a touch screen the deck slides to delete, and its Edit dialog has the button too. */}
                        <Button size="sm" variant="ghost" className="ml-auto pointer-coarse:hidden" aria-label={`Delete ${d.name}`} onClick={() => setDeleting(d)}>
                          <Trash2 size={14} /> Delete
                        </Button>
                      </div>
                    </Card>
                  </SwipeToDelete>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {logs.length > 0 && (
        <Card className="mt-8 p-5">
          <h2 className="text-sm font-semibold">Study activity, past year</h2>
          <ActivityHeatmap logs={logs} now={now} />
        </Card>
      )}

      {cards.length > 0 && (
        <section className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="text-sm font-semibold">Reviews, last 30 days</h2>
            <BarChart
              label="Reviews per day, last 30 days"
              highlightLast
              data={stats.history.map((h) => ({
                key: h.day,
                label: new Date(`${h.day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
                value: h.count,
              }))}
              valueLabel={(v) => `${v} review${v === 1 ? "" : "s"}`}
            />
          </Card>
          <Card className="p-5">
            <h2 className="text-sm font-semibold">Coming up, next 7 days</h2>
            <BarChart
              label="Review cards due in the next 7 days"
              data={stats.forecast.map((v, i) => {
                const d = new Date(now);
                d.setDate(d.getDate() + i);
                return {
                  key: String(i),
                  label: i === 0 ? "Today (incl. overdue)" : d.toLocaleDateString(undefined, { weekday: "long" }),
                  value: v,
                };
              })}
              valueLabel={(v) => `${v} due`}
            />
            <dl className="mt-4 grid grid-cols-4 gap-2 text-center text-xs">
              {(
                [
                  ["New", stats.totals.new],
                  ["Learning", stats.totals.learning],
                  ["Young", stats.totals.review - stats.totals.mature],
                  ["Mature", stats.totals.mature],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="rounded-lg bg-surface-2 py-2">
                  <dt className="text-muted">{label}</dt>
                  <dd className="text-base font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </section>
      )}

      <DeckRetention decks={decks} deckOf={deckOf} logs={logs} now={now} />

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete deck?"
        footer={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                if (!deleting) return;
                await deleteDeck(db, deleting.id);
                setDeleting(null);
                notify("Deck deleted.");
              }}
            >
              Delete deck
            </Button>
          </>
        }
      >
        {deleting && (
          <p className="text-sm">
            “{deleting.name}” and its {cardCount(perDeck.get(deleting.id)?.total ?? 0)} will be deleted on all your devices. This
            cannot be undone. Notes the cards were made from are kept.
          </p>
        )}
      </Modal>

      <DeckDialog open={creating} onClose={() => setCreating(false)} onCreate={async (n, d) => {
        await createDeck(db, n, d);
        setCreating(false);
      }} />
    </div>
  );
}

function DeckDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, description: string) => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="New deck">
      {open && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            onCreate(String(f.get("name") ?? ""), String(f.get("description") ?? ""));
          }}
        >
          <Input name="name" data-autofocus placeholder="Deck name, e.g. Spanish verbs" aria-label="Deck name" maxLength={200} required />
          <Textarea name="description" placeholder="What is this deck for? (optional)" aria-label="Description" rows={3} maxLength={5000} />
          <div className="flex justify-end">
            <Button type="submit" variant="primary">
              Create deck
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
