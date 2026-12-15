import { describe, expect, it } from "vitest";
import type { Rating, SrsState } from "../model";
import {
  DAY,
  DEFAULT_CONFIG,
  MINUTE,
  formatInterval,
  initialSrsState,
  previewIntervals,
  schedule,
} from "./scheduler";

const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);

function reviewCard(overrides: Partial<SrsState> = {}): SrsState {
  return {
    ...initialSrsState(NOW),
    state: "review",
    interval: 10,
    ease: 2.5,
    reps: 5,
    due: NOW,
    lastReviewedAt: NOW - 10 * DAY,
    ...overrides,
  };
}

describe("new and learning cards", () => {
  it("starts new cards due immediately with the starting ease", () => {
    const s = initialSrsState(NOW);
    expect(s).toMatchObject({ state: "new", due: NOW, ease: 2.5, reps: 0, lapses: 0 });
  });

  it("walks through the learning steps on good", () => {
    let s = initialSrsState(NOW);
    s = schedule(s, 3, NOW);
    expect(s.state).toBe("learning");
    expect(s.step).toBe(1);
    expect(s.due - NOW).toBe(10 * MINUTE);

    s = schedule(s, 3, s.due);
    expect(s.state).toBe("review");
    expect(s.interval).toBe(DEFAULT_CONFIG.graduatingInterval);
    expect(s.reps).toBe(2);
  });

  it("resets to the first step on again", () => {
    let s = schedule(initialSrsState(NOW), 3, NOW);
    s = schedule(s, 1, NOW);
    expect(s).toMatchObject({ state: "learning", step: 0, due: NOW + MINUTE });
  });

  it("makes hard on the first step sit between the first two steps", () => {
    const s = schedule(initialSrsState(NOW), 2, NOW);
    expect(s.due - NOW).toBe(5.5 * MINUTE);
    expect(s.step).toBe(0);
  });

  it("graduates straight to the easy interval on easy", () => {
    const s = schedule(initialSrsState(NOW), 4, NOW);
    expect(s).toMatchObject({ state: "review", interval: 4, due: NOW + 4 * DAY });
  });

  it("does not change ease while learning", () => {
    let s = initialSrsState(NOW);
    for (const r of [1, 2, 3, 1, 3, 3] as Rating[]) s = schedule(s, r, NOW);
    expect(s.ease).toBe(2.5);
  });
});

describe("review cards", () => {
  it("multiplies the interval by ease on good", () => {
    const s = schedule(reviewCard(), 3, NOW);
    expect(s.interval).toBe(25);
    expect(s.ease).toBe(2.5);
    expect(s.due).toBe(NOW + 25 * DAY);
  });

  it("lowers ease and grows slowly on hard", () => {
    const s = schedule(reviewCard(), 2, NOW);
    expect(s.ease).toBe(2.35);
    expect(s.interval).toBe(12);
  });

  it("raises ease and adds a bonus on easy", () => {
    const s = schedule(reviewCard(), 4, NOW);
    expect(s.ease).toBe(2.65);
    expect(s.interval).toBe(33);
  });

  it("treats again as a lapse and sends the card to relearning", () => {
    const s = schedule(reviewCard(), 1, NOW);
    expect(s).toMatchObject({
      state: "relearning",
      lapses: 1,
      ease: 2.3,
      interval: 5,
      due: NOW + 10 * MINUTE,
    });
  });

  it("returns a relearned card with its lapsed interval", () => {
    let s = schedule(reviewCard(), 1, NOW);
    s = schedule(s, 3, s.due);
    expect(s).toMatchObject({ state: "review", interval: 5 });
  });

  it("never lets ease fall below the minimum", () => {
    let s = reviewCard({ ease: 1.35 });
    for (let i = 0; i < 5; i++) s = schedule({ ...s, state: "review" }, 1, NOW);
    expect(s.ease).toBe(DEFAULT_CONFIG.minEase);
  });

  it("credits overdue time when the card was still remembered", () => {
    const onTime = schedule(reviewCard(), 3, NOW);
    const late = schedule(reviewCard(), 3, NOW + 10 * DAY);
    expect(late.interval).toBeGreaterThan(onTime.interval);
  });

  it("caps intervals at the maximum", () => {
    const s = schedule(reviewCard({ interval: 30_000 }), 4, NOW);
    expect(s.interval).toBe(DEFAULT_CONFIG.maxInterval);
  });

  it("keeps hard < good < easy even for tiny intervals and low ease", () => {
    for (const interval of [1, 2, 3, 5, 8]) {
      for (const ease of [1.3, 1.5, 2.5]) {
        const card = reviewCard({ interval, ease });
        const p = previewIntervals(card, NOW);
        expect(p[2]).toBeGreaterThan(interval * DAY - 1);
        expect(p[3]).toBeGreaterThan(p[2]);
        expect(p[4]).toBeGreaterThan(p[3]);
        expect(p[1]).toBeLessThan(p[2]);
      }
    }
  });

  it("is deterministic and does not mutate its input", () => {
    const card = reviewCard();
    const copy = structuredClone(card);
    expect(schedule(card, 3, NOW)).toEqual(schedule(card, 3, NOW));
    expect(card).toEqual(copy);
  });

  it("grows intervals over a long run of good answers", () => {
    let s = initialSrsState(NOW);
    let t = NOW;
    const intervals: number[] = [];
    for (let i = 0; i < 8; i++) {
      s = schedule(s, 3, t);
      t = s.due;
      if (s.state === "review") intervals.push(s.interval);
    }
    for (let i = 1; i < intervals.length; i++) {
      expect(intervals[i]).toBeGreaterThan(intervals[i - 1]);
    }
  });
});

describe("formatInterval", () => {
  it.each([
    [30_000, "1m"],
    [10 * MINUTE, "10m"],
    [3 * 60 * MINUTE, "3h"],
    [4 * DAY, "4d"],
    [60 * DAY, "2mo"],
    [547 * DAY, "1.5y"],
  ])("formats %i as %s", (ms, label) => {
    expect(formatInterval(ms)).toBe(label);
  });
});
