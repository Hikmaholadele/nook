import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as register } from "@/app/api/auth/register/route";
import { createUser } from "./auth/users";
import { AUTH_LIMITS, clear, clientIp, hit, pruneRateLimits } from "./auth/rate-limit";
import { SESSION_COOKIE, signSession, verifySession } from "./auth/session";
import { getDb, resetDbForTests } from "./db/client";
import { authRateLimits } from "./db/schema";
import { readJson } from "./http";

const rule = { limit: 3, windowMs: 60_000 };

function jsonRequest(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://nook.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", host: "nook.test", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeAll(async () => {
  resetDbForTests();
  await createUser({ email: "carol@example.com", name: "Carol", password: "open sesame" });
}, 60_000);

describe("rate limiter", () => {
  it("allows up to the limit, then refuses with a retry time", async () => {
    const t = 1_000_000;
    for (let i = 0; i < rule.limit; i++) expect(await hit("k:basic", rule, t + i)).toEqual({ ok: true });
    expect(await hit("k:basic", rule, t + 10_000)).toEqual({ ok: false, retryAfterSeconds: 50 });
  });

  it("starts a fresh window once the old one has passed", async () => {
    const t = 2_000_000;
    for (let i = 0; i <= rule.limit; i++) await hit("k:window", rule, t);
    expect((await hit("k:window", rule, t + 59_999)).ok).toBe(false);
    expect(await hit("k:window", rule, t + 60_000)).toEqual({ ok: true });
  });

  it("keeps keys independent and can clear one", async () => {
    const t = 3_000_000;
    for (let i = 0; i <= rule.limit; i++) await hit("k:a", rule, t);
    expect((await hit("k:a", rule, t)).ok).toBe(false);
    expect((await hit("k:b", rule, t)).ok).toBe(true);
    await clear("k:a");
    expect((await hit("k:a", rule, t)).ok).toBe(true);
  });

  it("prunes counters older than the longest window", async () => {
    const longest = Math.max(...Object.values(AUTH_LIMITS).map((r) => r.windowMs));
    const now = 10_000_000_000;
    await hit("k:old", rule, now - longest - 1);
    await hit("k:fresh", rule, now);
    await pruneRateLimits(now);
    const db = await getDb();
    const keys = (await db.select({ key: authRateLimits.key }).from(authRateLimits)).map((r) => r.key);
    expect(keys).toContain("k:fresh");
    expect(keys).not.toContain("k:old");
  });

  it("reads the client address from proxy headers", () => {
    const h = (init: Record<string, string>) => new Headers(init);
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIp(h({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(h({}))).toBe("unknown");
  });
});

describe("sign-in endpoint", () => {
  it("locks out repeated guesses for one account with 429 and Retry-After", async () => {
    const attempt = (password: string) =>
      login(jsonRequest("/api/auth/login", { email: "carol@example.com", password }, { "x-forwarded-for": "192.0.2.1" }));

    for (let i = 0; i < AUTH_LIMITS.loginPerEmail.limit; i++) {
      expect((await attempt("wrong password")).status).toBe(401);
    }
    // Even the right password is refused while locked out.
    const locked = await attempt("open sesame");
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await locked.json()).error).toMatch(/Too many attempts/);
  }, 60_000);

  it("signs in and resets the account counter on success", async () => {
    await clear("login:email:carol@example.com");
    const ok = await login(
      jsonRequest("/api/auth/login", { email: "Carol@Example.com", password: "open sesame" }, { "x-forwarded-for": "192.0.2.2" }),
    );
    expect(ok.status).toBe(200);
    expect(ok.cookies.get(SESSION_COOKIE)?.httpOnly).toBe(true);
    const db = await getDb();
    const keys = (await db.select({ key: authRateLimits.key }).from(authRateLimits)).map((r) => r.key);
    expect(keys).not.toContain("login:email:carol@example.com");
  }, 30_000);

  it("limits account creation per address", async () => {
    const ip = { "x-forwarded-for": "192.0.2.3" };
    // Fill the bucket directly rather than hashing ten passwords.
    for (let i = 0; i < AUTH_LIMITS.registerPerIp.limit; i++) {
      await hit("register:ip:192.0.2.3", AUTH_LIMITS.registerPerIp);
    }
    const res = await register(
      jsonRequest("/api/auth/register", { email: "dave@example.com", name: "Dave", password: "hunter22!" }, ip),
    );
    expect(res.status).toBe(429);
  });

  it("creates no account when the server cannot sign sessions", async () => {
    const attempt = () =>
      register(
        jsonRequest("/api/auth/register", { email: "erin@example.com", name: "Erin", password: "hunter22!" }, { "x-forwarded-for": "192.0.2.4" }),
      );
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SECRET", "");
    try {
      await expect(attempt()).rejects.toThrow("AUTH_SECRET");
    } finally {
      vi.unstubAllEnvs();
    }
    // Once that is fixed, the same address can still sign up.
    expect((await attempt()).status).toBe(201);
  }, 30_000);
});

describe("request parsing", () => {
  const schema = z.object({ n: z.number() });

  it("accepts a valid same-origin JSON body", async () => {
    const r = await readJson(jsonRequest("/x", { n: 1 }, { origin: "http://nook.test" }), schema);
    expect(r).toEqual({ ok: true, data: { n: 1 } });
  });

  it.each([
    ["non-JSON content type", jsonRequest("/x", { n: 1 }, { "content-type": "text/plain" }), 415],
    ["cross-site origin", jsonRequest("/x", { n: 1 }, { origin: "https://evil.example" }), 403],
    ["malformed origin", jsonRequest("/x", { n: 1 }, { origin: "not a url" }), 403],
    ["malformed JSON", jsonRequest("/x", "{oops"), 400],
    ["schema mismatch", jsonRequest("/x", { n: "1" }), 400],
  ])("rejects a %s", async (_name, req, status) => {
    const r = await readJson(req, schema);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(status);
  });
});

describe("session tokens", () => {
  it("round-trips claims and rejects tampering", async () => {
    const token = await signSession({ userId: "u1", version: 3 });
    expect(await verifySession(token)).toEqual({ userId: "u1", version: 3 });
    const [h, p, s] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ sub: "u2", v: 3 })).toString("base64url");
    expect(await verifySession(`${h}.${forged}.${s}`)).toBeNull();
    expect(await verifySession(`${h}.${p}.`)).toBeNull();
    expect(await verifySession(undefined)).toBeNull();
  });
});
