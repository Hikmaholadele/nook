import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as forgot } from "@/app/api/auth/forgot-password/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as reset } from "@/app/api/auth/reset-password/route";
import { siteUrl } from "./auth/password-reset";
import { AUTH_LIMITS, hit } from "./auth/rate-limit";
import { SESSION_COOKIE, signSession } from "./auth/session";
import { createUser, userFromCookies } from "./auth/users";
import { getDb, resetDbForTests } from "./db/client";
import { authRateLimits } from "./db/schema";
import { emailAvailable, type Email } from "./email/send";

const outbox = vi.hoisted(() => ({ sent: [] as Email[], later: [] as (() => Promise<void>)[], fail: false }));

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => Promise<void>) => outbox.later.push(task),
}));
vi.mock("./email/send", async (original) => ({
  ...(await original<typeof import("./email/send")>()),
  sendEmail: async (email: Email) => {
    if (outbox.fail) throw new Error("mail server down");
    outbox.sent.push(email);
  },
}));

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://nook.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", host: "nook.test", ...headers },
    body: JSON.stringify(body),
  });
}

/** Requests a link and returns its token, or null when nothing was sent. */
async function requestLink(email: string): Promise<string | null> {
  const res = await forgot(post("/api/auth/forgot-password", { email }));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  for (const task of outbox.later.splice(0)) await task();
  return outbox.sent.pop()?.text.match(/#token=(\S+)/)?.[1] ?? null;
}

const submit = (token: string, password: string) => reset(post("/api/auth/reset-password", { token, password }));
const signIn = async (email: string, password: string) =>
  (await login(post("/api/auth/login", { email, password }))).status;
const cookies = (value: string) => ({ get: () => ({ value }) });

let ada: Awaited<ReturnType<typeof createUser>>;

beforeAll(async () => {
  resetDbForTests();
  ada = await createUser({ email: "ada@example.com", name: "Ada", password: "first password" });
}, 60_000);
beforeEach(async () => {
  outbox.sent.length = 0;
  outbox.later.length = 0;
  outbox.fail = false;
  await (await getDb()).delete(authRateLimits);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("password reset", () => {
  it("emails a link that sets a new password once, signs in, and ends other sessions", async () => {
    const oldSession = await signSession({ userId: ada.id, version: ada.sessionVersion });
    expect(await userFromCookies(cookies(oldSession))).not.toBeNull();
    const earlier = (await requestLink("ada@example.com"))!;
    const token = (await requestLink(" Ada@Example.com "))!;

    const res = await submit(token, "second password");
    expect(res.status).toBe(200);
    expect((await res.json()).user.email).toBe("ada@example.com");
    const session = res.cookies.get(SESSION_COOKIE)!;
    expect(session.httpOnly).toBe(true);
    expect(await userFromCookies(cookies(session.value))).toMatchObject({ id: ada.id });
    expect(await userFromCookies(cookies(oldSession))).toBeNull();

    expect(await signIn("ada@example.com", "first password")).toBe(401);
    expect(await signIn("ada@example.com", "second password")).toBe(200);
    // The used link and the one sent before it are both dead.
    expect((await submit(token, "third password")).status).toBe(400);
    expect((await submit(earlier, "third password")).status).toBe(400);
  }, 60_000);

  it("lets only one of two simultaneous submissions through", async () => {
    const token = (await requestLink("ada@example.com"))!;
    const statuses = (await Promise.all([submit(token, "racing one"), submit(token, "racing two")])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 400]);
  }, 60_000);

  it("answers the same for an unknown address, and sends nothing", async () => {
    expect(await requestLink("nobody@example.com")).toBeNull();
  });

  it("gives the same answer when the mail server fails, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    outbox.fail = true;
    expect(await requestLink("ada@example.com")).toBeNull();
    expect(log).toHaveBeenCalledOnce();
  });

  it("refuses expired, forged and session tokens, and weak passwords", async () => {
    const token = (await requestLink("ada@example.com"))!;
    const [h, , s] = token.split(".");
    const other = Buffer.from(JSON.stringify({ sub: crypto.randomUUID(), exp: 9_999_999_999 })).toString("base64url");
    expect((await submit(`${h}.${other}.${s}`, "new password")).status).toBe(400);
    expect((await submit("nonsense", "new password")).status).toBe(400);
    expect((await submit(await signSession({ userId: ada.id, version: 1 }), "new password")).status).toBe(400);
    const weak = await submit(token, "short");
    expect((await weak.json()).details.fieldErrors.password).toBeDefined();

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61 * 60_000 });
    expect((await submit(token, "new password")).status).toBe(400);
  });

  it("does not accept a reset token as a session", async () => {
    const token = (await requestLink("ada@example.com"))!;
    expect(await userFromCookies(cookies(token))).toBeNull();
  });

  it("limits emails per account, known or not", async () => {
    for (const email of ["ada@example.com", "nobody@example.com"]) {
      for (let i = 0; i < AUTH_LIMITS.forgotPerEmail.limit; i++) await hit(`forgot:email:${email}`, AUTH_LIMITS.forgotPerEmail);
      expect((await forgot(post("/api/auth/forgot-password", { email }))).status).toBe(429);
    }
    expect(outbox.later).toHaveLength(0);
  });

  it("clears a sign-in lockout", async () => {
    for (let i = 0; i <= AUTH_LIMITS.loginPerEmail.limit; i++) await hit("login:email:ada@example.com", AUTH_LIMITS.loginPerEmail);
    expect(await signIn("ada@example.com", "whatever it was")).toBe(429);
    await submit((await requestLink("ada@example.com"))!, "after lockout");
    expect(await signIn("ada@example.com", "after lockout")).toBe(200);
  }, 60_000);
});

describe("configuration", () => {
  it("says reset is unavailable in production without a mail server", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "https://nook.example");
    for (const name of ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD"]) vi.stubEnv(name, "");
    expect(emailAvailable()).toBe(false);
    expect((await forgot(post("/api/auth/forgot-password", { email: "ada@example.com" }))).status).toBe(503);
    for (const name of ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD"]) vi.stubEnv(name, "x");
    expect(emailAvailable()).toBe(true);
  });

  it("never takes the link's host from the request in production", () => {
    const forged = post("/x", {}, { host: "evil.example", "x-forwarded-host": "evil.example" });
    for (const name of ["APP_URL", "VERCEL_ENV", "VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_BRANCH_URL", "VERCEL_URL"]) vi.stubEnv(name, "");
    vi.stubEnv("NODE_ENV", "production");
    expect(siteUrl(forged)).toBeNull();
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "nook.example");
    vi.stubEnv("VERCEL_URL", "nook-abc123.example");
    expect(siteUrl(forged)).toBe("https://nook.example");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(siteUrl(forged)).toBe("https://nook-abc123.example");
    vi.stubEnv("APP_URL", "https://notes.example/");
    expect(siteUrl(forged)).toBe("https://notes.example");
  });
});
