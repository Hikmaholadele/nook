"use client";

import Link from "next/link";
import { useMemo } from "react";
import { BarChart } from "@/components/bar-chart";
import { Card } from "@/components/ui";
import type { Deck, ReviewLog } from "@/lib/model";
import { retentionByDeck, retentionPercent, weeklyRetention } from "@/lib/srs/insights";
import { DAY } from "@/lib/srs/scheduler";

interface Props {
  deckOf: Map<string, string>;
  logs: ReviewLog[];
  now: number;
}

/** How well each deck was remembered over the last 30 days, weakest first. */
export function DeckRetention({ decks, deckOf, logs, now }: Props & { decks: Deck[] }) {
  const rows = useMemo(() => {
    // The same 30 days as the retention figure at the top of the page.
    const byDeck = retentionByDeck(deckOf, logs, now - 30 * DAY);
    return decks
      .flatMap((deck) => {
        const retention = byDeck.get(deck.id);
        return retention ? [{ deck, ...retention, share: retention.remembered / retention.answered }] : [];
      })
      .sort((a, b) => a.share - b.share || a.deck.name.localeCompare(b.deck.name));
  }, [decks, deckOf, logs, now]);
  if (rows.length === 0) return null;

  return (
    <Card className="mt-4 p-5">
      <h2 className="text-sm font-semibold">Retention by deck, last 30 days</h2>
      <p className="mt-1 text-xs text-muted">
        How often you remembered a card that was due for review, weakest deck first. Cards you are still learning do not
        count{rows.length < decks.length ? ", and decks without reviews are left out" : ""}.
      </p>
      <table className="mt-3 w-full table-fixed text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th scope="col" className="w-2/5 pb-1 font-medium">
              Deck
            </th>
            <th scope="col" className="pb-1 font-medium">
              Remembered
            </th>
            <th scope="col" className="w-20 pb-1 text-right font-medium">
              Reviews
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ deck, share, answered, remembered }) => (
            <tr key={deck.id}>
              <th scope="row" className="truncate py-1.5 pr-3 text-left font-normal">
                <Link href={`/app/study/deck?id=${deck.id}`} title={deck.name} className="hover:underline">
                  {deck.name}
                </Link>
              </th>
              <td className="py-1.5">
                <div className="flex items-center gap-2">
                  <div aria-hidden="true" className="h-2 min-w-0 flex-1 overflow-hidden rounded-r-[4px] bg-surface-2">
                    <div className="h-full rounded-r-[4px] bg-accent" style={{ width: `${share * 100}%` }} />
                  </div>
                  <span className="w-10 shrink-0 text-right tabular-nums">
                    {retentionPercent({ answered, remembered })}%
                  </span>
                </div>
              </td>
              <td className="py-1.5 text-right tabular-nums text-muted">{answered.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** One deck's retention, week by week. */
export function RetentionHistory({ deckId, deckOf, logs, now }: Props & { deckId: string }) {
  const weeks = useMemo(() => weeklyRetention(deckOf, logs, deckId, now), [deckOf, logs, deckId, now]);
  const answered = weeks.reduce((sum, w) => sum + w.answered, 0);
  const remembered = weeks.reduce((sum, w) => sum + w.remembered, 0);
  if (answered === 0) return null;

  return (
    <Card className="mt-6 p-5">
      <h2 className="text-sm font-semibold">Retention, last {weeks.length} weeks</h2>
      <p className="mt-1 text-xs text-muted">
        Remembered in {retentionPercent({ answered, remembered })}% of {answered.toLocaleString()} review
        {answered === 1 ? "" : "s"} of cards that were due. A full bar is 100%.
      </p>
      <BarChart
        label={`Retention per week, last ${weeks.length} weeks`}
        height={72}
        max={100}
        data={weeks.map((w) => ({
          key: w.day,
          label: `week of ${new Date(`${w.day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`,
          value: w.answered === 0 ? null : retentionPercent(w),
          valueLabel:
            w.answered === 0
              ? "No reviews"
              : `${retentionPercent(w)}% of ${w.answered.toLocaleString()} review${w.answered === 1 ? "" : "s"}`,
        }))}
      />
    </Card>
  );
}
