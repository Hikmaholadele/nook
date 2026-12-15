import type { CardState, Rating, SrsState } from "../model";

/**
 * Spaced-repetition scheduler.
 *
 * A refinement of the SM-2 algorithm with learning steps, similar in spirit to
 * the scheduler popularised by desktop flashcard apps:
 *
 * - New cards walk through short *learning steps* (minutes) before graduating
 *   to day-based review intervals.
 * - Review intervals grow by the card's *ease factor*; ratings nudge the ease.
 * - Forgetting a review card ("again") is a *lapse*: ease drops, the card goes
 *   through *relearning steps* and comes back with a shrunken interval.
 * - Reviewing a card late credits part of the extra time it was remembered.
 *
 * Everything here is pure: the same input always yields the same output, which
 * makes the behaviour easy to test and safe to run on any device offline.
 */

export const MINUTE = 60_000;
export const DAY = 86_400_000;

export interface SchedulerConfig {
  /** Learning steps for new cards, in minutes. */
  learningSteps: number[];
  /** Relearning steps after a lapse, in minutes. */
  relearningSteps: number[];
  /** Interval (days) when a card graduates from learning with "good". */
  graduatingInterval: number;
  /** Interval (days) when a learning card is rated "easy". */
  easyInterval: number;
  startingEase: number;
  minEase: number;
  /** Multiplier applied to an "easy" review on top of the ease. */
  easyBonus: number;
  /** Multiplier applied to a "hard" review. */
  hardMultiplier: number;
  /** Fraction of the old interval kept after a lapse. */
  lapseMultiplier: number;
  minLapseInterval: number;
  maxInterval: number;
}

export const DEFAULT_CONFIG: SchedulerConfig = {
  learningSteps: [1, 10],
  relearningSteps: [10],
  graduatingInterval: 1,
  easyInterval: 4,
  startingEase: 2.5,
  minEase: 1.3,
  easyBonus: 1.3,
  hardMultiplier: 1.2,
  lapseMultiplier: 0.5,
  minLapseInterval: 1,
  maxInterval: 36_500,
};

export const RATING_LABELS: Record<Rating, string> = {
  1: "Again",
  2: "Hard",
  3: "Good",
  4: "Easy",
};

export function initialSrsState(now: number, config = DEFAULT_CONFIG): SrsState {
  return {
    state: "new",
    due: now,
    interval: 0,
    ease: config.startingEase,
    reps: 0,
    lapses: 0,
    step: 0,
    lastReviewedAt: null,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function clampInterval(days: number, config: SchedulerConfig): number {
  return Math.min(config.maxInterval, Math.max(1, Math.round(days)));
}

/** Handles cards that are in (re)learning steps or brand new. */
function scheduleStep(
  card: SrsState,
  rating: Rating,
  now: number,
  config: SchedulerConfig,
): SrsState {
  const relearning = card.state === "relearning";
  const steps = relearning ? config.relearningSteps : config.learningSteps;
  const stepState: CardState = relearning ? "relearning" : "learning";
  const base = { ...card, reps: card.reps + 1, lastReviewedAt: now };

  // Leaving the steps: back to a day-based review interval.
  const graduate = (interval: number): SrsState => ({
    ...base,
    state: "review",
    step: 0,
    interval,
    due: now + interval * DAY,
  });

  // A relearning card returns with the interval its lapse left it.
  const graduateInterval = relearning
    ? Math.max(config.minLapseInterval, card.interval)
    : config.graduatingInterval;

  switch (rating) {
    case 1: {
      const minutes = steps[0] ?? 1;
      return { ...base, state: stepState, step: 0, due: now + minutes * MINUTE };
    }
    case 2: {
      // Repeat the current step; on the first step use the average of the
      // first two steps so "hard" is a little longer than "again".
      const current = steps[card.step] ?? steps[steps.length - 1] ?? 1;
      const next = steps[card.step + 1];
      const minutes = card.step === 0 && next !== undefined ? (current + next) / 2 : current;
      return { ...base, state: stepState, step: card.step, due: now + minutes * MINUTE };
    }
    case 3: {
      const nextStep = card.state === "new" ? 1 : card.step + 1;
      if (nextStep >= steps.length) return graduate(graduateInterval);
      return {
        ...base,
        state: stepState,
        step: nextStep,
        due: now + steps[nextStep] * MINUTE,
      };
    }
    case 4: {
      const interval = relearning ? graduateInterval + 1 : config.easyInterval;
      return graduate(interval);
    }
  }
}

function scheduleReview(
  card: SrsState,
  rating: Rating,
  now: number,
  config: SchedulerConfig,
): SrsState {
  const base = { ...card, reps: card.reps + 1, lastReviewedAt: now };
  const interval = Math.max(1, card.interval);
  const daysLate = Math.max(0, (now - card.due) / DAY);

  if (rating === 1) {
    const ease = Math.max(config.minEase, round2(card.ease - 0.2));
    const lapsedInterval = clampInterval(
      Math.max(config.minLapseInterval, interval * config.lapseMultiplier),
      config,
    );
    const firstStep = config.relearningSteps[0];
    if (firstStep === undefined) {
      return {
        ...base,
        ease,
        lapses: card.lapses + 1,
        interval: lapsedInterval,
        due: now + lapsedInterval * DAY,
      };
    }
    return {
      ...base,
      state: "relearning",
      step: 0,
      ease,
      lapses: card.lapses + 1,
      interval: lapsedInterval,
      due: now + firstStep * MINUTE,
    };
  }

  let ease = card.ease;
  let next: number;
  if (rating === 2) {
    ease = Math.max(config.minEase, round2(card.ease - 0.15));
    next = interval * config.hardMultiplier + daysLate / 4;
    next = Math.max(next, interval + 1);
  } else if (rating === 3) {
    next = (interval + daysLate / 2) * card.ease;
  } else {
    ease = round2(card.ease + 0.15);
    next = (interval + daysLate) * card.ease * config.easyBonus;
  }

  // Keep the answer buttons strictly ordered: hard < good < easy.
  const hardInterval = clampInterval(
    Math.max(interval * config.hardMultiplier + daysLate / 4, interval + 1),
    config,
  );
  let days = clampInterval(next, config);
  if (rating === 3) days = Math.max(days, Math.min(config.maxInterval, hardInterval + 1));
  if (rating === 4) {
    const good = Math.max(
      clampInterval((interval + daysLate / 2) * card.ease, config),
      Math.min(config.maxInterval, hardInterval + 1),
    );
    days = Math.max(days, Math.min(config.maxInterval, good + 1));
  }

  return { ...base, state: "review", step: 0, ease, interval: days, due: now + days * DAY };
}

/** Returns the card's next scheduling state after being answered with `rating`. */
export function schedule(
  card: SrsState,
  rating: Rating,
  now: number,
  config: SchedulerConfig = DEFAULT_CONFIG,
): SrsState {
  if (card.state === "review") return scheduleReview(card, rating, now, config);
  return scheduleStep(card, rating, now, config);
}

/** The delay (ms from `now`) each rating would produce. Used for button hints. */
export function previewIntervals(
  card: SrsState,
  now: number,
  config: SchedulerConfig = DEFAULT_CONFIG,
): Record<Rating, number> {
  const ratings: Rating[] = [1, 2, 3, 4];
  return Object.fromEntries(
    ratings.map((r) => [r, schedule(card, r, now, config).due - now]),
  ) as Record<Rating, number>;
}

/** Formats a delay like "1m", "10m", "3d", "2.1mo", "1.5y". */
export function formatInterval(ms: number): string {
  const minutes = ms / MINUTE;
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))}m`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)}h`;
  const days = ms / DAY;
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${(days / 30).toFixed(1).replace(/\.0$/, "")}mo`;
  return `${(days / 365).toFixed(1).replace(/\.0$/, "")}y`;
}
