import { after, NextResponse, type NextRequest } from "next/server";
import { forgotPasswordSchema } from "@/lib/sync/schemas";
import { sendResetEmail, siteUrl } from "@/server/auth/password-reset";
import { AUTH_LIMITS, clientIp, hit } from "@/server/auth/rate-limit";
import { emailAvailable } from "@/server/email/send";
import { jsonError, readJson, tooManyRequests } from "@/server/http";

export async function POST(req: NextRequest) {
  const body = await readJson(req, forgotPasswordSchema);
  if (!body.ok) return body.response;
  const { email } = body.data;

  const site = siteUrl(req);
  if (!site || !emailAvailable()) {
    console.error("Password reset is unavailable: set SMTP_HOST, SMTP_USER and SMTP_PASSWORD (and APP_URL outside Vercel).");
    return jsonError(503, "Password reset by email is not available yet. Please try again later.");
  }

  for (const [key, rule] of [
    [`forgot:ip:${clientIp(req.headers)}`, AUTH_LIMITS.forgotPerIp],
    [`forgot:email:${email}`, AUTH_LIMITS.forgotPerEmail],
  ] as const) {
    const limited = await hit(key, rule);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);
  }

  // Looked up and sent after responding, so neither the answer nor its timing
  // reveals whether the address has an account.
  after(async () => {
    try {
      await sendResetEmail(email, site);
    } catch (err) {
      console.error("Could not send a password reset email:", err);
    }
  });
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
