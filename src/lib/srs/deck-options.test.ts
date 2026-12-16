import { describe, expect, it } from "vitest";
import type { Card, CardState, Deck, ReviewLog } from "../model";
import { deckSchema } from "../sync/schemas";
import {
  deckLimitMap,
  deckLimits,
  formatSteps,
  limitText,
  parseDeckOptions,
  parseSteps,
  schedulerConfigFor,
  stepsText,
  studyQueue,
} from "./deck-options";
import { buildQueue } from "./queue";
import { DAY, DEFAULT_CONFIG, MINUTE, initialSrsState, schedule } from "./scheduler";

const NOW = new Date(2026, 11, 16, 12, 0, 0).getTime();
const GLOBAL = { newPerDay: 20, reviewsPerDay: 200 };
let seq = 0;

function deck(id: string, over: Partial<Deck> = {}): Deck {
  return { id, createdAt: 0, updatedAt: 0, deletedAt: null, name: id, description: "", ...over };
}

function card(deckId: string, over: Partial<Card> = {}): Card {
  seq++;
  return {
    id: `c${seq}`,
    createdAt: NOW - 10_000 + seq,
    updatedAt: NOW,
    deletedAt: null,
    deckId,
    noteId: null,
    front: "Q",
    back: "A",
    suspended: false,
    ...initialSrsState(NOW),
    ...over,
  };
}

function log(cardId: string, stateBefore: CardState): ReviewLog {
  seq++;
  return {
    id: `l${seq}`,
    createdAt: NOW - MINUTE,
    updatedAt: NOW - MINUTE,
    deletedAt: null,
    cardId,
    rating: 3,
    reviewedAt: NOW - MINUTE,
    stateBefore,
    intervalBefore: 0,
    intervalAfter: 1,
    durationMs: 1000,
  };
}

const many = (n: number, deckId: string, over: Partial<Card> = {}) =>
  Array.from({ length: n }, () => card(deckId, over));

describe("parseSteps / formatSteps", () => {
  it.each([
    ["1m 10m", [1, 10]],
    ["1 10", [1, 10]],
    ["1m, 1h, 1d", [1, 60, 1440]],
    ["1.5h", [90]],
    ["  ", []],
    ["30d", [43_200]],
  ])("parses %j", (text, steps) => {
    expect(parseSteps(text)).toEqual(steps);
  });

  it.each(["0m", "31d", "ten", "5w", "-1m", "1m ".repeat(11)])("rejects %j", (text) => {
    expect(parseSteps(text)).toBeNull();
  });

  it("formats steps in the largest exact unit and round-trips", () => {
    expect(formatSteps([1, 10, 90, 120, 1440, 2880])).toBe("1m 10m 90m 2h 1d 2d");
    expect(parseSteps(formatSteps([1, 90, 1440]))).toEqual([1, 90, 1440]);
  });
});

describe("parseDeckOptions", () => {
  const blank = { newPerDay: "", reviewsPerDay: "", learningSteps: "", relearningSteps: "" };

  it("turns blank fields into null (use the default)", () => {
    expect(parseDeckOptions(blank)).toEqual({
      ok: true,
      options: { newPerDay: null, reviewsPerDay: null, learningSteps: null, relearningSteps: null },
    });
  });

  it("parses filled fields", () => {
    const result = parseDeckOptions({
      newPerDay: " 5 ",
      reviewsPerDay: "0",
      learningSteps: "1m 10m 1h",
      relearningSteps: "20m",
    });
    expect(result).toEqual({
      ok: true,
      options: { newPerDay: 5, reviewsPerDay: 0, learningSteps: [1, 10, 60], relearningSteps: [20] },
    });
  });

  it("reports every invalid field at once", () => {
    const result = parseDeckOptions({
      newPerDay: "-1",
      reviewsPerDay: "10000",
      learningSteps: "soon",
      relearningSteps: "10m",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors).sort()).toEqual(["learningSteps", "newPerDay", "reviewsPerDay"]);
    expect(result.errors.newPerDay).toMatch(/0 to 9999/);
    expect(result.errors.learningSteps).toMatch(/1m 10m 1h 1d/);
  });

  it.each(["2.5", "1e3", "ten"])("rejects the daily limit %j", (text) => {
    const result = parseDeckOptions({ ...blank, reviewsPerDay: text });
    expect(result.ok).toBe(false);
  });

  it("round-trips a deck's stored options through the form text", () => {
    const d = deck("d", { newPerDay: 7, reviewsPerDay: null, learningSteps: [1, 90, 1440], relearningSteps: null });
    const result = parseDeckOptions({
      newPerDay: limitText(d.newPerDay),
      reviewsPerDay: limitText(d.reviewsPerDay),
      learningSteps: stepsText(d.learningSteps),
      relearningSteps: stepsText(d.relearningSteps),
    });
    expect(result).toEqual({
      ok: true,
      options: { newPerDay: 7, reviewsPerDay: null, learningSteps: [1, 90, 1440], relearningSteps: null },
    });
  });
});

describe("deck limits and scheduler config", () => {
  it("falls back to the global limits for missing or null options", () => {
    expect(deckLimits(undefined, GLOBAL)).toEqual(GLOBAL);
    expect(deckLimits(deck("a"), GLOBAL)).toEqual(GLOBAL);
    expect(deckLimits(deck("a", { newPerDay: 5, reviewsPerDay: null }), GLOBAL)).toEqual({
      newPerDay: 5,
      reviewsPerDay: 200,
    });
    expect(deckLimits(deck("a", { newPerDay: 0 }), GLOBAL).newPerDay).toBe(0);
  });

  it("only maps decks that override a limit", () => {
    const map = deckLimitMap([deck("a"), deck("b", { reviewsPerDay: 50 })], GLOBAL);
    expect([...map.keys()]).toEqual(["b"]);
    expect(map.get("b")).toEqual({ newPerDay: 20, reviewsPerDay: 50 });
  });

  it("uses the deck's steps and keeps the other scheduler defaults", () => {
    expect(schedulerConfigFor(undefined)).toEqual(DEFAULT_CONFIG);
    expect(schedulerConfigFor(deck("a", { learningSteps: [] }))).toEqual(DEFAULT_CONFIG);
    const config = schedulerConfigFor(deck("a", { learningSteps: [5, 60, 1440], relearningSteps: [] }));
    expect(config).toEqual({ ...DEFAULT_CONFIG, learningSteps: [5, 60, 1440], relearningSteps: [] });
  });

  it("drives the scheduler through custom learning steps", () => {
    const config = schedulerConfigFor(deck("a", { learningSteps: [5, 60, 1440] }));
    let state = schedule(initialSrsState(NOW), 3, NOW, config);
    expect(state).toMatchObject({ state: "learning", step: 1, due: NOW + 60 * MINUTE });
    state = schedule(state, 3, NOW, config);
    expect(state).toMatchObject({ state: "learning", step: 2, due: NOW + DAY });
    state = schedule(state, 3, NOW, config);
    expect(state.state).toBe("review");
    expect(schedule(initialSrsState(NOW), 1, NOW, config).due).toBe(NOW + 5 * MINUTE);
  });

  it("skips relearning when a deck has no relearning steps", () => {
    const config = schedulerConfigFor(deck("a", { relearningSteps: [] }));
    const review = { ...initialSrsState(NOW), state: "review" as const, interval: 10, due: NOW };
    expect(schedule(review, 1, NOW, config)).toMatchObject({ state: "review", interval: 5, lapses: 1 });
  });
});

describe("per-deck queues", () => {
  const decks = [deck("small", { newPerDay: 2, reviewsPerDay: 3 }), deck("plain")];

  it("caps each deck in the all-decks queue while the global limit caps the total", () => {
    const cards = [
      ...many(5, "small"),
      ...many(5, "small", { state: "review", interval: 3, due: NOW - DAY }),
      ...many(4, "plain"),
    ];
    const q = studyQueue(decks, cards, [], NOW, { newPerDay: 5, reviewsPerDay: 200 });
    const fromSmall = q.cards.filter((c) => c.deckId === "small");
    expect(fromSmall.filter((c) => c.state === "new")).toHaveLength(2);
    expect(fromSmall.filter((c) => c.state === "review")).toHaveLength(3);
    // Global new limit 5: 2 from "small", the remaining 3 from "plain".
    expect(q.counts.new).toBe(5);
    expect(q.cards.filter((c) => c.deckId === "plain")).toHaveLength(3);
  });

  it("uses the deck's own limits when studying one deck", () => {
    const cards = [...many(30, "big"), ...many(5, "small")];
    const big = [deck("big", { newPerDay: 25 }), ...decks];
    // The deck limit replaces the global one, even when it is higher.
    expect(studyQueue(big, cards, [], NOW, GLOBAL, "big").counts.new).toBe(25);
    expect(studyQueue(big, cards, [], NOW, GLOBAL, "small").counts.new).toBe(2);
    expect(studyQueue(big, cards, [], NOW, GLOBAL, "plain").counts.new).toBe(0);
  });

  it("counts today's reviews against the deck they came from", () => {
    const small = many(4, "small");
    const plain = many(4, "plain");
    const logs = [log(small[0].id, "new"), log(plain[0].id, "new")];
    small[0] = { ...small[0], state: "learning", due: NOW + 10 * MINUTE };
    plain[0] = { ...plain[0], state: "learning", due: NOW + 10 * MINUTE };
    const q = buildQueue([...small, ...plain], logs, NOW, GLOBAL, undefined, deckLimitMap(decks, GLOBAL));
    // "small" allows 2 new a day and already introduced 1; "plain" is uncapped.
    expect(q.cards.filter((c) => c.deckId === "small" && c.state === "new")).toHaveLength(1);
    expect(q.cards.filter((c) => c.deckId === "plain" && c.state === "new")).toHaveLength(3);
  });
});

describe("deck schema", () => {
  const base = { id: "d", createdAt: 1, updatedAt: 1, deletedAt: null, name: "D", description: "" };

  it("accepts decks saved before study options existed", () => {
    expect(deckSchema.parse(base)).toEqual(base);
  });

  it("accepts valid options and rejects out-of-range ones", () => {
    const ok = { ...base, newPerDay: 0, reviewsPerDay: null, learningSteps: [1, 1440], relearningSteps: [] };
    expect(deckSchema.parse(ok)).toEqual(ok);
    expect(deckSchema.safeParse({ ...base, newPerDay: -1 }).success).toBe(false);
    expect(deckSchema.safeParse({ ...base, newPerDay: 1.5 }).success).toBe(false);
    expect(deckSchema.safeParse({ ...base, learningSteps: [] }).success).toBe(false);
    expect(deckSchema.safeParse({ ...base, learningSteps: [0] }).success).toBe(false);
    expect(deckSchema.safeParse({ ...base, relearningSteps: new Array(11).fill(1) }).success).toBe(false);
  });
});
