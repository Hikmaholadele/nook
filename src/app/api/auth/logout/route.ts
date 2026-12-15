import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE, sessionCookieOptions } from "@/server/auth/session";
import { revokeSessions, userFromCookies } from "@/server/auth/users";
import { readJson } from "@/server/http";

const schema = z.object({ everywhere: z.boolean().optional() });

export async function POST(req: NextRequest) {
  const body = await readJson(req, schema);
  if (!body.ok) return body.response;
  if (body.data.everywhere) {
    const user = await userFromCookies(req.cookies);
    if (user) await revokeSessions(user.id);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  return res;
}
