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

/** Calls back when another tab signs out, or signs in to a different account. */
export function onAccountChange(user: SessionUser, changed: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === CACHE_KEY && cachedUser()?.id !== user.id) changed();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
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
  // First, or it would end the session about to begin.
  await finishSignOut();
  const data = await postJson<{ user: SessionUser }>(path, body);
  setUnfinishedSignOut(null);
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

const SIGN_OUT_KEY = "nook:sign-out";

/** A sign-out the server has not confirmed: of this device, or of every device. */
type SignOut = "here" | "everywhere";

export function unfinishedSignOut(): SignOut | null {
  try {
    const value = localStorage.getItem(SIGN_OUT_KEY);
    return value === "here" || value === "everywhere" ? value : null;
  } catch {
    return null;
  }
}

function setUnfinishedSignOut(value: SignOut | null): void {
  try {
    if (value) localStorage.setItem(SIGN_OUT_KEY, value);
    else localStorage.removeItem(SIGN_OUT_KEY);
  } catch {
    /* storage unavailable */
  }
}

let finishing: Promise<void> | null = null;

/**
 * Sends a sign-out that has not reached the server yet, if there is one. Only
 * the server can remove the session cookie, so after signing out offline the
 * browser still holds a working session until this succeeds.
 */
export function finishSignOut(): Promise<void> {
  finishing ??= sendSignOut().finally(() => {
    finishing = null;
  });
  return finishing;
}

async function sendSignOut(): Promise<void> {
  const signOut = unfinishedSignOut();
  if (!signOut) return;
  try {
    await postJson("/api/auth/logout", { everywhere: signOut === "everywhere" });
    setUnfinishedSignOut(null);
  } catch {
    /* kept for the next attempt */
  }
}

export async function logout(everywhere = false): Promise<void> {
  cacheUser(null);
  setUnfinishedSignOut(everywhere ? "everywhere" : "here");
  await finishSignOut();
}

/** `undefined` means the server could not be reached. */
export async function fetchMe(): Promise<SessionUser | null | undefined> {
  await finishSignOut();
  if (unfinishedSignOut()) return null; // signed out, even if the cookie still works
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
