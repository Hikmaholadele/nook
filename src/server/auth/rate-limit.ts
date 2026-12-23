import "server-only";
import { eq, lt, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { authRateLimits } from "../db/schema";

/**
 * Fixed-window rate limiting for authentication endpoints, stored in Postgres
 * so every serverless instance shares the same counters.
 *
 * Each call to `hit` counts one attempt against a key such as
 * `login:email:ada@example.com`. A key resets when its window has passed.
 */

export interface RateLimitRule {
  /** Attempts allowed per window. */
  limit: number;
  windowMs: number;
}

export type RateLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

const MINUTE = 60_000;

export const AUTH_LIMITS = {
  /** Guessing one account's password. */
  loginPerEmail: { limit: 10, windowMs: 15 * MINUTE },
  /** Spraying many accounts from one address. */
  loginPerIp: { limit: 50, windowMs: 15 * MINUTE },
  /** Mass account creation from one address. */
  registerPerIp: { limit: 10, windowMs: 60 * MINUTE },
  /** Filling one person's inbox with reset emails. */
  forgotPerEmail: { limit: 3, windowMs: 60 * MINUTE },
  /** Requesting reset emails for many accounts from one address. */
  forgotPerIp: { limit: 20, windowMs: 60 * MINUTE },
  /** Submitting reset links from one address. */
  resetPerIp: { limit: 20, windowMs: 15 * MINUTE },
} satisfies Record<string, RateLimitRule>;

/** Counts one attempt for `key` and reports whether it is within the rule. */
export async function hit(key: string, rule: RateLimitRule, now = Date.now()): Promise<RateLimitResult> {
  const db = await getDb();
  const expired = sql`${authRateLimits.windowStart} <= ${now - rule.windowMs}`;
  const [row] = await db
    .insert(authRateLimits)
    .values({ key, windowStart: now, count: 1 })
    .onConflictDoUpdate({
      target: authRateLimits.key,
      set: {
        count: sql`CASE WHEN ${expired} THEN 1 ELSE ${authRateLimits.count} + 1 END`,
        windowStart: sql`CASE WHEN ${expired} THEN ${now} ELSE ${authRateLimits.windowStart} END`,
      },
    })
    .returning({ count: authRateLimits.count, windowStart: authRateLimits.windowStart });

  // Occasionally clear out keys whose window ended long ago so the table stays small.
  if (Math.random() < 0.01) await pruneRateLimits(now);

  if (row.count <= rule.limit) return { ok: true };
  const retryAfterMs = row.windowStart + rule.windowMs - now;
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
}

/** Forgets the attempts recorded for `key`, e.g. after a successful sign-in. */
export async function clear(key: string): Promise<void> {
  const db = await getDb();
  await db.delete(authRateLimits).where(eq(authRateLimits.key, key));
}

/** Deletes counters older than the longest window in use. */
export async function pruneRateLimits(now = Date.now()): Promise<void> {
  const longest = Math.max(...Object.values(AUTH_LIMITS).map((r) => r.windowMs));
  const db = await getDb();
  await db.delete(authRateLimits).where(lt(authRateLimits.windowStart, now - longest));
}

/**
 * The client address for rate limiting. On Vercel the platform sets
 * `x-forwarded-for` (first entry is the client) and `x-real-ip`; elsewhere,
 * run behind a proxy that does the same. Falls back to a shared bucket.
 */
export function clientIp(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}
