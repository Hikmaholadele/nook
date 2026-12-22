import { NextResponse, type NextRequest } from "next/server";
import { resetPasswordSchema } from "@/lib/sync/schemas";
import { resetPassword } from "@/server/auth/password-reset";
import { AUTH_LIMITS, clear, clientIp, hit } from "@/server/auth/rate-limit";
import { SESSION_COOKIE, sessionCookieOptions, signSession } from "@/server/auth/session";
import { jsonError, readJson, tooManyRequests } from "@/server/http";

export async function POST(req: NextRequest) {
  const body = await readJson(req, resetPasswordSchema);
  if (!body.ok) return body.response;
  const limited = await hit(`reset:ip:${clientIp(req.headers)}`, AUTH_LIMITS.resetPerIp);
  if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);

  const user = await resetPassword(body.data.token, body.data.password);
  if (!user) return jsonError(400, "This link has expired or was already used. Request a new one.");
  await clear(`login:email:${user.email}`);
  const token = await signSession({ userId: user.id, version: user.sessionVersion });
  const res = NextResponse.json({ user: { id: user.id, email: user.email, name: user.name } });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
}
