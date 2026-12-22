export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

const CACHE_KEY = "nook:user";

/** The last signed-in user, kept so the app can open offline. */
export function cachedUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

export function cacheUser(user: SessionUser | null): void {
  try {
    if (user) localStorage.setItem(CACHE_KEY, JSON.stringify(user));
    else localStorage.removeItem(CACHE_KEY);
  } catch {
    /* storage unavailable */
  }
}

export class AuthRequestError extends Error {
  constructor(
    message: string,
    public fieldErrors: Record<string, string[] | undefined> = {},
  ) {
    super(message);
  }
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthRequestError("You appear to be offline. Connect to the internet and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new AuthRequestError(
      data.error === "Invalid request" ? "Please check the highlighted fields." : (data.error ?? "Something went wrong."),
      data.details?.fieldErrors ?? {},
    );
  }
  return data as T;
}

/** For endpoints that sign the user in. */
async function post(path: string, body: unknown): Promise<{ user: SessionUser }> {
  const data = await postJson<{ user: SessionUser }>(path, body);
  cacheUser(data.user);
  return data;
}

export const login = (email: string, password: string) => post("/api/auth/login", { email, password });

export const register = (name: string, email: string, password: string) =>
  post("/api/auth/register", { name, email, password });

export const requestPasswordReset = (email: string) =>
  postJson<{ ok: true }>("/api/auth/forgot-password", { email });

export const resetPassword = (token: string, password: string) =>
  post("/api/auth/reset-password", { token, password });

export async function logout(everywhere = false): Promise<void> {
  cacheUser(null);
  await fetch("/api/auth/logout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ everywhere }),
  }).catch(() => {});
}

/** `undefined` means the server could not be reached. */
export async function fetchMe(): Promise<SessionUser | null | undefined> {
  try {
    const res = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { user: SessionUser | null };
    cacheUser(data.user);
    return data.user;
  } catch {
    return undefined;
  }
}
