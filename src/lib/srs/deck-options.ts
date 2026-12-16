import type { Card, Deck, DeckOptions, ReviewLog } from "../model";
import { buildQueue, type StudyLimits, type StudyQueue } from "./queue";
import { DEFAULT_CONFIG, type SchedulerConfig } from "./scheduler";

/**
 * Per-deck study options layered over the user's global settings.
 *
 * A deck may override its daily limits and its (re)learning steps. Anything it
 * leaves as `null` falls back to the global daily limits (Settings) or the
 * scheduler defaults.
 */

export function deckLimits(deck: Deck | undefined, global: StudyLimits): StudyLimits {
  return {
    newPerDay: deck?.newPerDay ?? global.newPerDay,
    reviewsPerDay: deck?.reviewsPerDay ?? global.reviewsPerDay,
  };
}

/** Limits for every deck that overrides at least one of them, keyed by deck id. */
export function deckLimitMap(decks: Deck[], global: StudyLimits): Map<string, StudyLimits> {
  const map = new Map<string, StudyLimits>();
  for (const deck of decks) {
    if (deck.newPerDay == null && deck.reviewsPerDay == null) continue;
    map.set(deck.id, deckLimits(deck, global));
  }
  return map;
}

export function schedulerConfigFor(
  deck: Deck | undefined,
  base: SchedulerConfig = DEFAULT_CONFIG,
): SchedulerConfig {
  const learningSteps = deck?.learningSteps;
  const relearningSteps = deck?.relearningSteps;
  return {
    ...base,
    learningSteps: learningSteps && learningSteps.length > 0 ? learningSteps : base.learningSteps,
    relearningSteps: relearningSteps ?? base.relearningSteps,
  };
}

const UNIT_MINUTES = { m: 1, h: 60, d: 1_440 } as const;
/** Longest step accepted, in minutes (30 days). */
export const MAX_STEP_MINUTES = 43_200;
export const MAX_STEPS = 10;

/**
 * Parses steps written like "1m 10m 1h 1d" (a bare number means minutes;
 * commas also separate). Returns the steps in minutes, or `null` when the
 * text is not valid. An empty string is an empty list.
 */
export function parseSteps(text: string): number[] | null {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.length > MAX_STEPS) return null;
  const steps: number[] = [];
  for (const part of parts) {
    const match = /^(\d+(?:\.\d+)?)([mhd]?)$/i.exec(part);
    if (!match) return null;
    const unit = (match[2] || "m").toLowerCase() as keyof typeof UNIT_MINUTES;
    const minutes = Math.round(Number(match[1]) * UNIT_MINUTES[unit]);
    if (minutes < 1 || minutes > MAX_STEP_MINUTES) return null;
    steps.push(minutes);
  }
  return steps;
}

/** Formats minutes back into the shortest exact form, e.g. [1, 90, 1440] -> "1m 90m 1d". */
export function formatSteps(steps: number[]): string {
  return steps
    .map((m) => (m % 1_440 === 0 ? `${m / 1_440}d` : m % 60 === 0 ? `${m / 60}h` : `${m}m`))
    .join(" ");
}

/**
 * Today's queue for one deck (its own limits apply) or, without `deckId`, for
 * all decks (each deck's limits apply, and the global limits cap the total).
 */
export function studyQueue(
  decks: Deck[],
  cards: Card[],
  logs: ReviewLog[],
  now: number,
  global: StudyLimits,
  deckId?: string | null,
): StudyQueue {
  if (deckId) {
    const deck = decks.find((d) => d.id === deckId);
    return buildQueue(cards, logs, now, deckLimits(deck, global), new Set([deckId]));
  }
  return buildQueue(cards, logs, now, global, undefined, deckLimitMap(decks, global));
}

/** Highest daily limit accepted, matching the global limits in Settings. */
export const MAX_DAILY_LIMIT = 9_999;

/** The deck settings form fields, as typed. Blank means "use the default". */
export interface DeckOptionsInput {
  newPerDay: string;
  reviewsPerDay: string;
  learningSteps: string;
  relearningSteps: string;
}

export type DeckOptionsErrors = Partial<Record<keyof DeckOptionsInput, string>>;

export type DeckOptionsResult =
  | { ok: true; options: Required<DeckOptions> }
  | { ok: false; errors: DeckOptionsErrors };

function parseLimit(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n <= MAX_DAILY_LIMIT ? n : undefined;
}

/** Text for an optional daily limit field: blank when the deck uses the default. */
export function limitText(value: number | null | undefined): string {
  return value == null ? "" : String(value);
}

/** Text for an optional steps field: blank when the deck uses the default. */
export function stepsText(steps: number[] | null | undefined): string {
  return steps?.length ? formatSteps(steps) : "";
}

/**
 * Validates the deck settings form. Returns the options to store (blank
 * fields become `null`, i.e. "use the default") or one message per invalid
 * field.
 */
export function parseDeckOptions(input: DeckOptionsInput): DeckOptionsResult {
  const errors: DeckOptionsErrors = {};
  const limitError = `Enter a whole number from 0 to ${MAX_DAILY_LIMIT}, or leave blank.`;
  const stepsError = `Write steps like "1m 10m 1h 1d": up to ${MAX_STEPS} steps, each from 1 minute to 30 days.`;

  const newPerDay = parseLimit(input.newPerDay);
  if (newPerDay === undefined) errors.newPerDay = limitError;
  const reviewsPerDay = parseLimit(input.reviewsPerDay);
  if (reviewsPerDay === undefined) errors.reviewsPerDay = limitError;
  const learningSteps = parseSteps(input.learningSteps);
  if (!learningSteps) errors.learningSteps = stepsError;
  const relearningSteps = parseSteps(input.relearningSteps);
  if (!relearningSteps) errors.relearningSteps = stepsError;

  if (
    newPerDay === undefined ||
    reviewsPerDay === undefined ||
    !learningSteps ||
    !relearningSteps
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    options: {
      newPerDay,
      reviewsPerDay,
      learningSteps: learningSteps.length ? learningSteps : null,
      relearningSteps: relearningSteps.length ? relearningSteps : null,
    },
  };
}
