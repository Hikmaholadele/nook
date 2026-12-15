import { NextResponse, type NextRequest } from "next/server";
import { registerSchema } from "@/lib/sync/schemas";
import { SESSION_COOKIE, sessionCookieOptions, signSession } from "@/server/auth/session";
import { EmailTakenError, createUser } from "@/server/auth/users";
import { jsonError, readJson } from "@/server/http";

export async function POST(req: NextRequest) {
  const body = await readJson(req, registerSchema);
  if (!body.ok) return body.response;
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
