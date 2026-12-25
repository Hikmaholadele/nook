"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/components/ui";
import type { ReviewLog } from "@/lib/model";
import { LEVELS, activityLevel, reviewActivity } from "@/lib/srs/insights";
import { startOfDay } from "@/lib/srs/queue";

const CELL = 13;
const PITCH = CELL + 3;

/** One hue, evenly spaced in lightness, each at least 2:1 against the card in both themes. */
const SHADES = ["bg-surface-2", "bg-accent/50", "bg-accent/[0.67]", "bg-accent/[0.83]", "bg-accent"];

/** Noon, so that no time zone or clock change moves it to another day. */
const dateOf = (day: string) => new Date(`${day}T12:00:00`);
const reviews = (n: number) => `${n.toLocaleString()} review${n === 1 ? "" : "s"}`;
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function rangeLabel(level: number, step: number): string {
  if (level === 0) return "0";
  const from = (level - 1) * step + 1;
  return level === LEVELS ? `${from}+` : `${from}–${level * step}`;
}

/**
 * Reviews per day over the past year: one column per week, Monday at the top.
 * Point at a day, or focus the chart and use the arrow keys, to read it. A
 * hidden table carries the same numbers for screen readers.
 */
export function ActivityHeatmap({ logs, now }: { logs: ReviewLog[]; now: number }) {
  const today = startOfDay(now);
  const activity = useMemo(() => reviewActivity(logs, today), [logs, today]);
  const [active, setActive] = useState<{ index: number; keyboard: boolean } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const last = activity.days.length - 1;
  const weeks = Array.from({ length: Math.ceil(activity.days.length / 7) }, (_, w) =>
    activity.days.slice(w * 7, w * 7 + 7),
  );
  const activeDay = active && activity.days[active.index];

  // Where the year does not fit, start at the recent end.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, []);

  function point(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const week = Math.floor((e.clientX - box.left) / PITCH);
    const weekday = Math.floor((e.clientY - box.top) / PITCH);
    const index = week * 7 + weekday;
    const inside = week >= 0 && weekday >= 0 && weekday < 7 && index <= last;
    setActive(inside ? { index, keyboard: false } : null);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const from = active?.index ?? last;
    const moves: Record<string, number> = {
      ArrowLeft: from - 7,
      ArrowRight: from + 7,
      ArrowUp: from - 1,
      ArrowDown: from + 1,
      Home: 0,
      End: last,
    };
    const to = moves[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const index = to < 0 || to > last ? from : to;
    setActive({ index, keyboard: true });
    const box = scroller.current;
    if (!box) return;
    const left = Math.floor(index / 7) * PITCH;
    if (left < box.scrollLeft) box.scrollLeft = left - PITCH;
    else if (left + PITCH > box.scrollLeft + box.clientWidth) box.scrollLeft = left + 2 * PITCH - box.clientWidth;
  }

  const describe = (d: { day: string; count: number }) => ({
    count: d.count === 0 ? "No reviews" : reviews(d.count),
    date: dateOf(d.day).toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" }),
  });
  const shown = activeDay ? describe(activeDay) : null;

  return (
    <figure className="relative">
      <p className="mt-1 min-h-5 text-xs text-muted">
        {shown ? (
          <>
            <span className="font-medium text-fg">{shown.count}</span> · {shown.date}
          </>
        ) : (
          `${reviews(activity.total)} on ${days(activity.activeDays)}. Longest streak: ${days(activity.longestStreak)}.`
        )}
      </p>
      {/* Only the arrow keys speak; following the pointer would be noise. */}
      <p role="status" className="sr-only">
        {shown && active?.keyboard ? `${shown.count}, ${shown.date}` : ""}
      </p>

      <div className="mt-2 flex text-[11px] leading-none text-muted">
        <div aria-hidden="true" className="w-8 shrink-0 pt-5">
          {WEEKDAYS.map((name, i) => (
            <div key={name} className="flex items-center" style={{ height: PITCH }}>
              {i % 2 === 0 && i < 6 ? name.slice(0, 3) : ""}
            </div>
          ))}
        </div>
        <div
          ref={scroller}
          tabIndex={0}
          role="group"
          aria-label="Reviews per day. Use the arrow keys to read each day."
          onKeyDown={onKeyDown}
          onFocus={() => setActive((a) => a ?? { index: last, keyboard: true })}
          onBlur={() => setActive(null)}
          className="overflow-x-auto rounded pb-2"
        >
          <div aria-hidden="true" className="relative h-5" style={{ width: weeks.length * PITCH }}>
            {weeks.map((week, w) => {
              const first = week.find((d) => d.day.endsWith("-01"));
              // A label is wider than a week, so there is no room for one at the very end.
              if (!first || w > weeks.length - 3) return null;
              return (
                <span key={first.day} className="absolute top-0.5" style={{ left: w * PITCH }}>
                  {dateOf(first.day).toLocaleDateString(undefined, { month: "short" })}
                </span>
              );
            })}
          </div>
          <div
            aria-hidden="true"
            data-testid="heatmap-days"
            className="flex"
            style={{ width: weeks.length * PITCH }}
            onPointerMove={point}
            onPointerDown={point}
            onPointerLeave={(e) => {
              // A finger leaves when it lifts; keep what it tapped.
              if (e.pointerType !== "touch") setActive(null);
            }}
          >
            {weeks.map((week, w) => (
              <div key={week[0].day} style={{ width: PITCH }}>
                {week.map((d, i) => (
                  <div key={d.day} style={{ height: PITCH }}>
                    <div
                      className={cn(
                        "rounded-[3px] forced-color-adjust-none",
                        SHADES[activityLevel(d.count, activity.step)],
                        active?.index === w * 7 + i && "ring-2 ring-fg",
                      )}
                      style={{ width: CELL, height: CELL }}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div aria-hidden="true" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
        <span>Reviews a day:</span>
        {SHADES.map((shade, level) => (
          <span key={shade} className="inline-flex items-center gap-1 tabular-nums">
            <span
              className={cn("rounded-[3px] forced-color-adjust-none", shade)}
              style={{ width: CELL, height: CELL }}
            />
            {rangeLabel(level, activity.step)}
          </span>
        ))}
      </div>

      <div className="sr-only">
        <table>
          <caption>Reviews per day, past year</caption>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              {WEEKDAYS.map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0].day}>
                <th scope="row">
                  {dateOf(week[0].day).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                </th>
                {WEEKDAYS.map((name, i) => (
                  <td key={name}>{week[i]?.count ?? ""}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
