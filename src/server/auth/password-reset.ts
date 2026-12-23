import "server-only";
import { createHmac } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, sql } from "drizzle-orm";
import { decodeJwt, jwtVerify, SignJWT } from "jose";
import type { NextRequest } from "next/server";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import { sendEmail } from "../email/send";
import { secretKey } from "./session";
import { BCRYPT_COST, type PublicUser } from "./users";

/**
 * Password reset links.
 *
 * The link carries a short-lived token signed with a key derived from
 * AUTH_SECRET and the account's current password hash. Changing the password
 * changes the key, so a used link, and every other link sent before it, stops
 * working without anything being stored.
 */

export const RESET_TTL_MINUTES = 60;

function resetKey(passwordHash: string): Uint8Array {
  return createHmac("sha256", secretKey()).update(`password-reset:${passwordHash}`).digest();
}

export async function createResetToken(user: { id: string; passwordHash: string }): Promise<string> {
  return new SignJWT()
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${RESET_TTL_MINUTES}m`)
    .sign(resetKey(user.passwordHash));
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Sets a new password and signs the account out everywhere. Returns null when
 * the token is invalid, expired or already used.
 */
export async function resetPassword(
  token: string,
  password: string,
): Promise<(PublicUser & { sessionVersion: number }) | null> {
  let userId: string | undefined;
  try {
    userId = decodeJwt(token).sub; // only to find the account; the signature is checked below
  } catch {
    return null;
  }
  if (!userId || !UUID.test(userId)) return null;

  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return null;
  try {
    await jwtVerify(token, resetKey(user.passwordHash), { algorithms: ["HS256"] });
  } catch {
    return null;
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  // Matching the old hash makes the link single-use even if it is submitted twice at once.
  const [updated] = await db
    .update(users)
    .set({ passwordHash, sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash)))
    .returning();
  if (!updated) return null;
  return { id: updated.id, email: updated.email, name: updated.name, sessionVersion: updated.sessionVersion };
}

/**
 * The site's own address for links in email. It never comes from the request
 * in production, because a forged Host header could then point a reset link
 * at someone else's site.
 */
export function siteUrl(req: NextRequest): string | null {
  const { APP_URL, VERCEL_ENV, VERCEL_PROJECT_PRODUCTION_URL, VERCEL_BRANCH_URL, VERCEL_URL } = process.env;
  if (APP_URL) return APP_URL.replace(/\/+$/, "");
  const host = VERCEL_ENV === "production" ? VERCEL_PROJECT_PRODUCTION_URL : VERCEL_BRANCH_URL || VERCEL_URL;
  if (host) return `https://${host}`;
  return process.env.NODE_ENV === "production" ? null : req.nextUrl.origin;
}

/** Emails a reset link if the address has an account; otherwise does nothing. */
export async function sendResetEmail(email: string, site: string): Promise<void> {
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!user) return;
  // In the fragment, so the token stays out of server logs and Referer headers.
  const link = `${site}/reset-password#token=${await createResetToken(user)}`;
  const valid = `The link works once and expires in ${RESET_TTL_MINUTES} minutes.`;
  const ignore = "If you did not ask for this, ignore this email. Your password stays the same.";
  await sendEmail({
    to: user.email,
    subject: "Reset your Nook password",
    text: `Someone asked to reset the password for your Nook account.\n\nChoose a new password:\n${link}\n\n${valid}\n\n${ignore}\n`,
    html: `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1c1c1a;max-width:480px">
<p>Someone asked to reset the password for your Nook account.</p>
<p><a href="${link}" style="display:inline-block;background:#0f766e;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none">Choose a new password</a></p>
<p>${valid}</p>
<p style="color:#66645c">${ignore}</p>
</div>`,
  });
}
