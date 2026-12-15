import { NextResponse, type NextRequest } from "next/server";
import { credentialsSchema } from "@/lib/sync/schemas";
import { SESSION_COOKIE, sessionCookieOptions, signSession } from "@/server/auth/session";
import { verifyCredentials } from "@/server/auth/users";
import { jsonError, readJson } from "@/server/http";

export async function POST(req: NextRequest) {
  const body = await readJson(req, credentialsSchema);
  if (!body.ok) return body.response;
  const user = await verifyCredentials(body.data.email, body.data.password);
  if (!user) return jsonError(401, "Email or password is incorrect.");
  const token = await signSession({ userId: user.id, version: user.sessionVersion });
  const res = NextResponse.json({ user: { id: user.id, email: user.email, name: user.name } });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
}
