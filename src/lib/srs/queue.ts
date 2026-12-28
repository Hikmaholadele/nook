import type { Card, ReviewLog } from "../model";
import { DAY } from "./scheduler";

export interface StudyLimits {
  newPerDay: number;
  reviewsPerDay: number;
}

export const DEFAULT_LIMITS: StudyLimits = { newPerDay: 20, reviewsPerDay: 200 };

/** Start of the local calendar day containing `ts`. */
export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Start of the next local calendar day. Not always 24 hours after this one's: clocks change. */
export function startOfTomorrow(ts: number): number {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** Local calendar day key such as "2026-12-15". */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function isActive(card: Card): boolean {
  return card.deletedAt === null && !card.suspended;
}

export interface QueueCounts {
  learning: number;
  review: number;
  new: number;
}

export interface StudyQueue {
  cards: Card[];
  counts: QueueCounts;
}

/**
 * Builds today's study queue: due (re)learning cards first, then due reviews
 * (most overdue first), then new cards in creation order. Daily limits take
 * the reviews already done today into account. A new card is due when it is
 * made, so only one skipped until tomorrow is not due yet.
 *
 * `limits` caps the queue as a whole. `perDeck` optionally caps individual
 * decks as well (see `deckLimitMap`); a card is only taken while both its
 * deck and the whole queue have budget left.
 */
export function buildQueue(
  cards: Card[],
  logs: ReviewLog[],
  now: number,
  limits: StudyLimits = DEFAULT_LIMITS,
  deckIds?: Set<string>,
  perDeck?: Map<string, StudyLimits>,
): StudyQueue {
  const todayStart = startOfDay(now);
  const endOfToday = startOfTomorrow(now);
  const inScope = cards.filter(
    (c) => isActive(c) && (!deckIds || deckIds.has(c.deckId)),
  );
  const deckOf = new Map(inScope.map((c) => [c.id, c.deckId]));

  let newDoneToday = 0;
  let reviewsDoneToday = 0;
  const doneByDeck = new Map<string, { new: number; review: number }>();
  for (const log of logs) {
    if (log.deletedAt !== null || log.reviewedAt < todayStart) continue;
    const deckId = deckOf.get(log.cardId);
    if (deckId === undefined) continue;
    const kind = log.stateBefore === "new" ? "new" : log.stateBefore === "review" ? "review" : null;
    if (!kind) continue;
    if (kind === "new") newDoneToday++;
    else reviewsDoneToday++;
    const done = doneByDeck.get(deckId) ?? { new: 0, review: 0 };
    done[kind]++;
    doneByDeck.set(deckId, done);
  }

  /** Takes cards in order while the overall and per-deck budgets allow. */
  const take = (list: Card[], kind: "new" | "review", overall: number): Card[] => {
    const key = kind === "new" ? "newPerDay" : "reviewsPerDay";
    const left = new Map<string, number>();
    const out: Card[] = [];
    for (const c of list) {
      if (out.length >= overall) break;
      const deckLimit = perDeck?.get(c.deckId);
      if (deckLimit) {
        const remaining =
          left.get(c.deckId) ?? Math.max(0, deckLimit[key] - (doneByDeck.get(c.deckId)?.[kind] ?? 0));
        if (remaining <= 0) continue;
        left.set(c.deckId, remaining - 1);
      }
      out.push(c);
    }
    return out;
  };

  // Learning cards due later today are still shown (the session waits for them).
  const learning = inScope
    .filter((c) => (c.state === "learning" || c.state === "relearning") && c.due < endOfToday)
    .sort((a, b) => a.due - b.due);

  const reviewBudget = Math.max(0, limits.reviewsPerDay - reviewsDoneToday);
  const review = take(
    inScope.filter((c) => c.state === "review" && c.due <= now).sort((a, b) => a.due - b.due),
    "review",
    reviewBudget,
  );

  const newBudget = Math.max(0, limits.newPerDay - newDoneToday);
  const fresh = take(
    inScope.filter((c) => c.state === "new" && c.due < endOfToday).sort((a, b) => a.createdAt - b.createdAt),
    "new",
    newBudget,
  );

  return {
    cards: [...learning, ...review, ...fresh],
    counts: { learning: learning.length, review: review.length, new: fresh.length },
  };
}

/**
 * The cards made from one note that can be studied today. Daily limits are
 * left out: they pace what Nook picks, and here the person picked the cards.
 * The answers still count towards the limits everywhere else.
 */
export function noteQueue(cards: Card[], noteId: string, now: number): StudyQueue {
  const own = cards.filter((c) => c.noteId === noteId);
  return buildQueue(own, [], now, { newPerDay: Infinity, reviewsPerDay: Infinity });
}

/** Picks the next card to show, honouring learning cards' due times. */
export function nextCard(queue: Card[], now: number): Card | undefined {
  const dueNow = queue.find((c) => c.state === "new" || c.due <= now);
  if (dueNow) return dueNow;
  // Nothing due yet; show the soonest learning card early rather than stall.
  return [...queue].sort((a, b) => a.due - b.due)[0];
}

/**
 * Whether an answer counts towards retention: only cards that were due for
 * review do. Those still being learned were seen minutes ago.
 */
export function testsMemory(log: ReviewLog): boolean {
  return log.deletedAt === null && log.stateBefore === "review";
}

export interface StudyStats {
  reviewsToday: number;
  /** Share of review-state answers today that were not "again" (0..1), or null. */
  retentionToday: number | null;
  /** Share of all review-state answers in the last 30 days not "again". */
  retention30d: number | null;
  /** Consecutive days with at least one review, ending today or yesterday. */
  streak: number;
  /** Reviews per day for the last `days` days, oldest first. */
  history: { day: string; count: number }[];
  /** Review cards due on each of the next 7 days (index 0 = today incl. overdue). */
  forecast: number[];
  totals: { new: number; learning: number; review: number; mature: number };
}

export function computeStats(
  cards: Card[],
  logs: ReviewLog[],
  now: number,
  days = 30,
): StudyStats {
  const todayStart = startOfDay(now);
  const live = logs.filter((l) => l.deletedAt === null);

  const perDay = new Map<string, number>();
  for (const log of live) {
    const key = dayKey(log.reviewedAt);
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }

  const history: { day: string; count: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    // Step by calendar day via Date to stay correct across DST changes.
    const d = new Date(todayStart);
    d.setDate(d.getDate() - i);
    const key = dayKey(d.getTime());
    history.push({ day: key, count: perDay.get(key) ?? 0 });
  }

  let streak = 0;
  const cursor = new Date(todayStart);
  if (!perDay.has(dayKey(cursor.getTime()))) cursor.setDate(cursor.getDate() - 1);
  while (perDay.has(dayKey(cursor.getTime()))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  const retention = (from: number) => {
    const answered = live.filter((l) => l.reviewedAt >= from && testsMemory(l));
    if (answered.length === 0) return null;
    return answered.filter((l) => l.rating !== 1).length / answered.length;
  };

  const forecast = new Array(7).fill(0) as number[];
  const totals = { new: 0, learning: 0, review: 0, mature: 0 };
  for (const card of cards) {
    if (!isActive(card)) continue;
    if (card.state === "new") totals.new++;
    else if (card.state === "review") {
      totals.review++;
      if (card.interval >= 21) totals.mature++;
      const offset = Math.max(0, Math.round((startOfDay(card.due) - todayStart) / DAY));
      if (offset < 7) forecast[offset]++;
    } else totals.learning++;
  }

  return {
    reviewsToday: live.filter((l) => l.reviewedAt >= todayStart).length,
    retentionToday: retention(todayStart),
    retention30d: retention(now - 30 * DAY),
    streak,
    history,
    forecast,
    totals,
  };
}
