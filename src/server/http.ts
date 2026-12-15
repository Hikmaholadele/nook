import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { z } from "zod";
import { userFromCookies, type PublicUser } from "./auth/users";

export function jsonError(status: number, error: string, details?: unknown) {
  return NextResponse.json({ error, details }, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Basic CSRF defence for cookie-authenticated JSON endpoints: require a JSON
 * content type (which a cross-site form cannot send without a CORS preflight)
 * and, when the browser sends an Origin header, require it to match.
 */
function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

export async function readJson<T extends z.ZodType>(
  req: NextRequest,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: NextResponse }> {
  if (!req.headers.get("content-type")?.includes("application/json")) {
    return { ok: false, response: jsonError(415, "Expected application/json") };
  }
  if (!sameOrigin(req)) return { ok: false, response: jsonError(403, "Cross-origin request refused") };
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return { ok: false, response: jsonError(400, "Invalid JSON") };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, response: jsonError(400, "Invalid request", parsed.error.flatten()) };
  }
  return { ok: true, data: parsed.data };
}

export async function requireUser(
  req: NextRequest,
): Promise<{ ok: true; user: PublicUser } | { ok: false; response: NextResponse }> {
  const user = await userFromCookies(req.cookies);
  if (!user) return { ok: false, response: jsonError(401, "Not signed in") };
  return { ok: true, user };
}
