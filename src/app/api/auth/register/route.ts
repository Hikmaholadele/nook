import { NextResponse, type NextRequest } from "next/server";
import { registerSchema } from "@/lib/sync/schemas";
import { AUTH_LIMITS, clientIp, hit } from "@/server/auth/rate-limit";
import { SESSION_COOKIE, secretKey, sessionCookieOptions, signSession } from "@/server/auth/session";
import { EmailTakenError, createUser } from "@/server/auth/users";
import { jsonError, readJson, tooManyRequests } from "@/server/http";

export async function POST(req: NextRequest) {
  const body = await readJson(req, registerSchema);
  if (!body.ok) return body.response;
  const limited = await hit(`register:ip:${clientIp(req.headers)}`, AUTH_LIMITS.registerPerIp);
  if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);
  // Fails here without AUTH_SECRET, before an account exists that the person was told could not be created.
  secretKey();
  try {
    const user = await createUser(body.data);
    const token = await signSession({ userId: user.id, version: user.sessionVersion });
    const res = NextResponse.json({ user: { id: user.id, email: user.email, name: user.name } }, { status: 201 });
    res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    return res;
  } catch (err) {
    if (err instanceof EmailTakenError) return jsonError(409, err.message);
    throw err;
  }
}
