import { describe, expect, it } from "vitest";
import type { CardState, Rating, ReviewLog } from "../model";
import { activityLevel, retentionByDeck, retentionPercent, reviewActivity, weeklyRetention } from "./insights";

// A Tuesday.
const NOW = new Date(2026, 11, 15, 12).getTime();
const at = (month: number, day: number, hour = 12, year = 2026) => new Date(year, month - 1, day, hour).getTime();
let seq = 0;

function log(reviewedAt: number, over: Partial<ReviewLog> = {}): ReviewLog {
  return {
    id: `l${seq++}`,
    createdAt: reviewedAt,
    updatedAt: reviewedAt,
    deletedAt: null,
    cardId: "c1",
    rating: 3,
    reviewedAt,
    stateBefore: "review",
    intervalBefore: 1,
    intervalAfter: 2,
    durationMs: 1000,
    ...over,
  };
}
const answer = (cardId: string, rating: Rating, when = NOW, stateBefore: CardState = "review") =>
  log(when, { cardId, rating, stateBefore });

describe("reviewActivity", () => {
  it("covers whole weeks from a Monday up to today", () => {
    const { days } = reviewActivity([], NOW);
    expect(days).toHaveLength(52 * 7 + 2);
    expect(days[0].day).toBe("2025-12-15");
    expect(new Date(`${days[0].day}T12:00:00`).getDay()).toBe(1);
    expect(days.at(-1)!.day).toBe("2026-12-15");
    expect(new Set(days.map((d) => d.day)).size).toBe(days.length);
  });

  it("keeps the current week when today is a Sunday or a Monday", () => {
    expect(reviewActivity([], at(12, 20), 2).days).toHaveLength(14);
    const monday = reviewActivity([], at(12, 21), 2).days;
    expect(monday).toHaveLength(8);
    expect(monday[0].day).toBe("2026-12-14");
  });

  it("counts reviews on their local day and leaves out undone, older and future ones", () => {
    const a = reviewActivity(
      [
        log(at(12, 14, 0)),
        log(at(12, 14, 23)),
        log(at(12, 15, 1)),
        log(at(12, 15), { deletedAt: NOW }),
        log(at(12, 16)),
        log(at(12, 14, 12, 2025)),
      ],
      NOW,
    );
    expect(a.days.slice(-3).map((d) => d.count)).toEqual([0, 2, 1]);
    expect(a).toMatchObject({ total: 3, activeDays: 2 });
  });

  it("finds the longest run of days, not the latest", () => {
    const logs = [at(3, 1), at(3, 2), at(3, 3), at(3, 5), at(12, 14), at(12, 15)].map((t) => log(t));
    expect(reviewActivity(logs, NOW).longestStreak).toBe(3);
    expect(reviewActivity([], NOW)).toMatchObject({ longestStreak: 0, total: 0, activeDays: 0 });
  });

  it("does not let one very long day decide the shades", () => {
    const logs = Array.from({ length: 10 }, (_, d) => Array.from({ length: 20 }, () => log(at(11, d + 1)))).flat();
    logs.push(...Array.from({ length: 500 }, () => log(at(11, 20))));
    const { step } = reviewActivity(logs, NOW);
    expect(step).toBe(5);
    expect([0, 1, 5, 6, 15, 16, 520].map((n) => activityLevel(n, step))).toEqual([0, 1, 1, 2, 3, 4, 4]);
  });

  it("shows a first review in the lightest shade", () => {
    const { step } = reviewActivity([log(NOW)], NOW);
    expect(activityLevel(1, step)).toBe(1);
  });
});

describe("retention", () => {
  const deckOf = new Map([
    ["c1", "d1"],
    ["c2", "d1"],
    ["c3", "d2"],
    ["c4", "d3"],
  ]);

  it("is counted per deck, from answers to cards due for review", () => {
    const decks = retentionByDeck(
      deckOf,
      [
        answer("c1", 3),
        answer("c2", 1),
        answer("c2", 2),
        answer("c3", 1),
        answer("c4", 1, NOW, "learning"),
        answer("c4", 1, NOW, "new"),
        answer("c1", 1, at(10, 1)),
        answer("gone", 1),
        { ...answer("c1", 1), deletedAt: NOW },
      ],
      at(11, 15),
    );
    expect([...decks]).toEqual([
      ["d1", { answered: 3, remembered: 2 }],
      ["d2", { answered: 1, remembered: 0 }],
    ]);
  });

  it("is split by week, keeping weeks without reviews", () => {
    const weeks = weeklyRetention(
      deckOf,
      [
        answer("c1", 3, at(12, 14, 0)), // Monday
        answer("c2", 1, at(12, 15)),
        answer("c1", 3, at(12, 13, 23)), // Sunday, so the week before
        answer("c1", 3, at(11, 22, 23)), // too old
        answer("c3", 1, at(12, 15)), // another deck
      ],
      "d1",
      NOW,
      4,
    );
    expect(weeks).toEqual([
      { day: "2026-11-23", answered: 0, remembered: 0 },
      { day: "2026-11-30", answered: 0, remembered: 0 },
      { day: "2026-12-07", answered: 1, remembered: 1 },
      { day: "2026-12-14", answered: 2, remembered: 1 },
    ]);
  });

  it("only reads 100% or 0% when that is exact", () => {
    expect(retentionPercent({ answered: 1000, remembered: 999 })).toBe(99);
    expect(retentionPercent({ answered: 1000, remembered: 1 })).toBe(1);
    expect(retentionPercent({ answered: 3, remembered: 3 })).toBe(100);
    expect(retentionPercent({ answered: 3, remembered: 0 })).toBe(0);
    expect(retentionPercent({ answered: 3, remembered: 2 })).toBe(67);
  });
});
