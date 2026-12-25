import type { ReviewLog } from "../model";
import { dayKey, startOfDay, testsMemory } from "./queue";

/** How many shades the heatmap has for days with reviews. */
export const LEVELS = 4;

export interface ActivityDay {
  /** Local calendar day such as "2026-12-15". */
  day: string;
  count: number;
}

export interface Activity {
  /** One entry per day, oldest first. Starts on a Monday and ends today, so the last week may be short. */
  days: ActivityDay[];
  total: number;
  activeDays: number;
  /** Most days in a row with at least one review. */
  longestStreak: number;
  /** Reviews per shade: 1 to `step` is the lightest, more than three times `step` the darkest. */
  step: number;
}

/** Local midnight, `days` calendar days from the day containing `ts`. Goes by date, so clock changes do not shift it. */
function shiftDay(ts: number, days: number): number {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** Start of the Monday on or before `ts`. */
function startOfWeek(ts: number): number {
  return shiftDay(ts, -((new Date(ts).getDay() + 6) % 7));
}

/** Reviews on each day of the last `weeks` weeks, the current one included. */
export function reviewActivity(logs: ReviewLog[], now: number, weeks = 53): Activity {
  const first = shiftDay(startOfWeek(now), -7 * (weeks - 1));
  const end = shiftDay(now, 1);
  const counts = new Map<string, number>();
  for (const log of logs) {
    if (log.deletedAt !== null || log.reviewedAt < first || log.reviewedAt >= end) continue;
    const key = dayKey(log.reviewedAt);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const days: ActivityDay[] = [];
  let total = 0;
  let run = 0;
  let longestStreak = 0;
  for (let at = first; at < end; at = shiftDay(at, 1)) {
    const day = dayKey(at);
    const count = counts.get(day) ?? 0;
    days.push({ day, count });
    total += count;
    run = count > 0 ? run + 1 : 0;
    longestStreak = Math.max(longestStreak, run);
  }

  // The scale ends at a busy day, not at the busiest: one marathon session
  // would otherwise make every other day look the same.
  const sorted = [...counts.values()].sort((a, b) => a - b);
  const busy = sorted[Math.ceil(sorted.length * 0.9) - 1] ?? 0;
  const step = Math.max(2, Math.ceil(busy / LEVELS));
  return { days, total, activeDays: counts.size, longestStreak, step };
}

/** Shade of a day in the heatmap: 0 for no reviews, up to `LEVELS`. */
export function activityLevel(count: number, step: number): number {
  return Math.min(LEVELS, Math.ceil(count / step));
}

/** Answers to cards that were due for review, and how many of them were remembered. */
export interface Retention {
  answered: number;
  remembered: number;
}

function add(to: Retention, log: ReviewLog) {
  to.answered++;
  if (log.rating !== 1) to.remembered++;
}

/** Whole percentage, never rounded up to 100 or down to 0 when that is not the case. */
export function retentionPercent({ answered, remembered }: Retention): number {
  if (remembered === 0) return 0;
  if (remembered === answered) return 100;
  return Math.min(99, Math.max(1, Math.round((remembered / answered) * 100)));
}

/** Retention of every deck with answers since `from`. `deckOf` maps card ids to deck ids. */
export function retentionByDeck(
  deckOf: Map<string, string>,
  logs: ReviewLog[],
  from: number,
): Map<string, Retention> {
  const decks = new Map<string, Retention>();
  for (const log of logs) {
    if (log.reviewedAt < from || !testsMemory(log)) continue;
    const deckId = deckOf.get(log.cardId);
    if (deckId === undefined) continue;
    let deck = decks.get(deckId);
    if (!deck) decks.set(deckId, (deck = { answered: 0, remembered: 0 }));
    add(deck, log);
  }
  return decks;
}

export interface RetentionWeek extends Retention {
  /** The Monday the week starts on. */
  day: string;
}

/** A deck's retention in each of the last `weeks` weeks, oldest first, the current one included. */
export function weeklyRetention(
  deckOf: Map<string, string>,
  logs: ReviewLog[],
  deckId: string,
  now: number,
  weeks = 12,
): RetentionWeek[] {
  const monday = startOfWeek(now);
  const out = Array.from({ length: weeks }, (_, i) => ({
    day: dayKey(shiftDay(monday, -7 * (weeks - 1 - i))),
    answered: 0,
    remembered: 0,
  }));
  const byDay = new Map(out.map((w) => [w.day, w]));
  for (const log of logs) {
    if (!testsMemory(log) || deckOf.get(log.cardId) !== deckId) continue;
    const week = byDay.get(dayKey(startOfWeek(log.reviewedAt)));
    if (week) add(week, log);
  }
  return out;
}
