import { NextResponse, type NextRequest } from "next/server";
import { credentialsSchema } from "@/lib/sync/schemas";
import { AUTH_LIMITS, clear, clientIp, hit } from "@/server/auth/rate-limit";
import { SESSION_COOKIE, sessionCookieOptions, signSession } from "@/server/auth/session";
import { verifyCredentials } from "@/server/auth/users";
import { jsonError, readJson, tooManyRequests } from "@/server/http";

export async function POST(req: NextRequest) {
  const body = await readJson(req, credentialsSchema);
  if (!body.ok) return body.response;

  const emailKey = `login:email:${body.data.email}`;
  for (const [key, rule] of [
    [`login:ip:${clientIp(req.headers)}`, AUTH_LIMITS.loginPerIp],
    [emailKey, AUTH_LIMITS.loginPerEmail],
  ] as const) {
    const limited = await hit(key, rule);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);
  }

  const user = await verifyCredentials(body.data.email, body.data.password);
  if (!user) return jsonError(401, "Email or password is incorrect.");
  await clear(emailKey);
  const token = await signSession({ userId: user.id, version: user.sessionVersion });
  const res = NextResponse.json({ user: { id: user.id, email: user.email, name: user.name } });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
}
