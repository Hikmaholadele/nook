import "server-only";
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import { SESSION_COOKIE, verifySession } from "./session";

export const BCRYPT_COST = 12;
// Compared against when the email is unknown, so both paths take as long.
const DUMMY_HASH = "$2b$12$qyLTj6/WbhV/1UiE9t0aU.AGpHSAvmJ1zPziemqxLoE4cqiM/BfJG";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
}

export class EmailTakenError extends Error {
  constructor() {
    super("An account with this email already exists.");
  }
}

export async function createUser(input: {
  email: string;
  name: string;
  password: string;
}): Promise<PublicUser & { sessionVersion: number }> {
  const db = await getDb();
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  const rows = await db
    .insert(users)
    .values({ email: input.email, name: input.name, passwordHash })
    .onConflictDoNothing({ target: users.email })
    .returning();
  const user = rows[0];
  if (!user) throw new EmailTakenError();
  return { id: user.id, email: user.email, name: user.name, sessionVersion: user.sessionVersion };
}

export async function verifyCredentials(
  email: string,
  password: string,
): Promise<(PublicUser & { sessionVersion: number }) | null> {
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) return null;
  return { id: user.id, email: user.email, name: user.name, sessionVersion: user.sessionVersion };
}

/** Resolves the signed-in user from a request's cookies, or null. */
export async function userFromCookies(cookies: {
  get(name: string): { value: string } | undefined;
}): Promise<PublicUser | null> {
  const claims = await verifySession(cookies.get(SESSION_COOKIE)?.value);
  if (!claims) return null;
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.id, claims.userId)).limit(1);
  if (!user || user.sessionVersion !== claims.version) return null;
  return { id: user.id, email: user.email, name: user.name };
}

/** Signs the user out on every device. */
export async function revokeSessions(userId: string): Promise<void> {
  const db = await getDb();
  await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, userId));
}
