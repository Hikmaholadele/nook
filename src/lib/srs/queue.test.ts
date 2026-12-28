import { describe, expect, it } from "vitest";
import type { Card, CardState, ReviewLog } from "../model";
import { buildQueue, computeStats, dayKey, nextCard, noteQueue, startOfDay, startOfTomorrow } from "./queue";
import { DAY, MINUTE, initialSrsState } from "./scheduler";

const NOW = new Date(2026, 11, 15, 12, 0, 0).getTime();
let seq = 0;

function card(overrides: Partial<Card> = {}): Card {
  seq++;
  return {
    id: `c${seq}`,
    createdAt: NOW - 1000 + seq,
    updatedAt: NOW,
    deletedAt: null,
    deckId: "d1",
    noteId: null,
    front: "Q",
    back: "A",
    suspended: false,
    ...initialSrsState(NOW),
    ...overrides,
  };
}

function log(cardId: string, at: number, stateBefore: CardState, rating: 1 | 2 | 3 | 4 = 3): ReviewLog {
  seq++;
  return {
    id: `l${seq}`,
    createdAt: at,
    updatedAt: at,
    deletedAt: null,
    cardId,
    rating,
    reviewedAt: at,
    stateBefore,
    intervalBefore: 0,
    intervalAfter: 1,
    durationMs: 1000,
  };
}

describe("buildQueue", () => {
  it("orders learning, then overdue reviews, then new cards", () => {
    const fresh = card();
    const r1 = card({ state: "review", interval: 3, due: NOW - 2 * DAY });
    const r2 = card({ state: "review", interval: 3, due: NOW - 5 * DAY });
    const learning = card({ state: "learning", due: NOW + 5 * MINUTE });
    const notDue = card({ state: "review", interval: 3, due: NOW + DAY });

    const q = buildQueue([fresh, r1, r2, learning, notDue], [], NOW);
    expect(q.cards.map((c) => c.id)).toEqual([learning.id, r2.id, r1.id, fresh.id]);
    expect(q.counts).toEqual({ learning: 1, review: 2, new: 1 });
  });

  it("leaves out cards of every kind skipped until tomorrow, and brings them back then", () => {
    const due = startOfTomorrow(NOW);
    const skipped = [card({ due }), card({ state: "learning", due }), card({ state: "review", interval: 3, due })];
    expect(buildQueue(skipped, [], NOW).cards).toEqual([]);
    expect(buildQueue(skipped, [], due - 1).cards).toEqual([]);
    expect(buildQueue(skipped, [], due).counts).toEqual({ new: 1, learning: 1, review: 1 });
  });

  it("fills the place of a skipped new card with the next one", () => {
    const [first, second] = [card({ due: startOfTomorrow(NOW) }), card()];
    expect(buildQueue([first, second], [], NOW, { newPerDay: 1, reviewsPerDay: 1 }).cards).toEqual([second]);
  });

  it("skips suspended, deleted and out-of-scope cards", () => {
    const cards = [
      card({ suspended: true }),
      card({ deletedAt: NOW }),
      card({ deckId: "other" }),
      card(),
    ];
    const q = buildQueue(cards, [], NOW, undefined, new Set(["d1"]));
    expect(q.cards).toHaveLength(1);
  });

  it("applies the daily new-card limit minus what was studied today", () => {
    const cards = Array.from({ length: 10 }, () => card());
    const logs = [log("x", NOW - MINUTE, "new"), log("y", NOW - MINUTE, "new")];
    // Logs only count for cards in scope.
    const scoped = [...cards, card({ id: "x", state: "learning", due: NOW + DAY * 2 }), card({ id: "y", state: "review", interval: 1, due: NOW + DAY })];
    const q = buildQueue(scoped, logs, NOW, { newPerDay: 5, reviewsPerDay: 100 });
    expect(q.counts.new).toBe(3);
  });

  it("ignores reviews from previous days when applying limits", () => {
    const c = card();
    const q = buildQueue([c], [log(c.id, NOW - 2 * DAY, "new")], NOW, {
      newPerDay: 1,
      reviewsPerDay: 1,
    });
    expect(q.counts.new).toBe(1);
  });
});

describe("nextCard", () => {
  it("prefers cards that are due now", () => {
    const later = card({ state: "learning", due: NOW + 5 * MINUTE });
    const fresh = card();
    expect(nextCard([later, fresh], NOW)?.id).toBe(fresh.id);
  });

  it("falls back to the soonest learning card", () => {
    const a = card({ state: "learning", due: NOW + 9 * MINUTE });
    const b = card({ state: "learning", due: NOW + 2 * MINUTE });
    expect(nextCard([a, b], NOW)?.id).toBe(b.id);
  });
});

describe("computeStats", () => {
  it("counts a streak ending today or yesterday", () => {
    const logs = [0, 1, 2, 4].map((d) => log("c", NOW - d * DAY, "review"));
    expect(computeStats([], logs, NOW).streak).toBe(3);

    const fromYesterday = [1, 2].map((d) => log("c", NOW - d * DAY, "review"));
    expect(computeStats([], fromYesterday, NOW).streak).toBe(2);
  });

  it("computes retention from review answers only", () => {
    const logs = [
      log("c", NOW - MINUTE, "review", 3),
      log("c", NOW - MINUTE, "review", 1),
      log("c", NOW - MINUTE, "review", 4),
      log("c", NOW - MINUTE, "review", 3),
      log("c", NOW - MINUTE, "new", 1),
    ];
    const s = computeStats([], logs, NOW);
    expect(s.retentionToday).toBe(0.75);
    expect(s.reviewsToday).toBe(5);
  });

  it("returns null retention when there is nothing to measure", () => {
    expect(computeStats([], [], NOW).retentionToday).toBeNull();
  });

  it("builds a 7-day forecast with overdue cards counted today", () => {
    const cards = [
      card({ state: "review", interval: 5, due: NOW - 3 * DAY }),
      card({ state: "review", interval: 5, due: NOW }),
      card({ state: "review", interval: 30, due: NOW + 2 * DAY }),
      card({ state: "review", interval: 30, due: NOW + 30 * DAY }),
      card(),
    ];
    const s = computeStats(cards, [], NOW);
    expect(s.forecast).toEqual([2, 0, 1, 0, 0, 0, 0]);
    expect(s.totals).toEqual({ new: 1, learning: 0, review: 4, mature: 2 });
  });

  it("produces one history entry per day", () => {
    const s = computeStats([], [log("c", NOW, "review")], NOW, 14);
    expect(s.history).toHaveLength(14);
    expect(s.history.at(-1)).toEqual({ day: dayKey(NOW), count: 1 });
  });
});

describe("noteQueue", () => {
  it("takes only the note's cards that can be studied today", () => {
    const mine = { noteId: "n1" };
    const fresh = card(mine);
    const due = card({ ...mine, state: "review", due: NOW - DAY });
    const learning = card({ ...mine, state: "learning", due: NOW + 5 * MINUTE });
    const cards = [
      fresh,
      due,
      learning,
      card({ ...mine, state: "review", due: NOW + 2 * DAY }),
      card({ ...mine, due: startOfTomorrow(NOW) }), // skipped until tomorrow
      card({ ...mine, suspended: true }),
      card({ ...mine, deletedAt: NOW }),
      card({ noteId: "n2" }),
      card(),
    ];
    const q = noteQueue(cards, "n1", NOW);
    expect(q.cards.map((c) => c.id)).toEqual([learning.id, due.id, fresh.id]);
    expect(q.counts).toEqual({ learning: 1, review: 1, new: 1 });
  });

  it("is not cut off by daily limits", () => {
    const cards = Array.from({ length: 250 }, () => card({ noteId: "n1" }));
    expect(noteQueue(cards, "n1", NOW).cards).toHaveLength(250);
  });
});

describe("day helpers", () => {
  it("startOfDay returns local midnight", () => {
    const d = new Date(startOfDay(NOW));
    expect([d.getHours(), d.getMinutes()]).toEqual([0, 0]);
    expect(dayKey(NOW)).toBe("2026-12-15");
  });
});
