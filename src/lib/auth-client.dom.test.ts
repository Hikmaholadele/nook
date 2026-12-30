// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cacheUser, cachedUser, fetchMe, finishSignOut, login, logout, onAccountChange, unfinishedSignOut } from "./auth-client";

const ada = { id: "1", email: "ada@example.com", name: "Ada" };

/** A server whose session cookie script cannot touch. */
let server: { reachable: boolean; signedIn: boolean; calls: string[] };

beforeEach(() => {
  localStorage.clear();
  cacheUser(ada);
  server = { reachable: true, signedIn: true, calls: [] };
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (!server.reachable) throw new TypeError("Failed to fetch");
    server.calls.push(`${path.split("/").at(-1)} ${init?.body ?? ""}`.trim());
    if (path.endsWith("/logout")) server.signedIn = false;
    if (path.endsWith("/login")) server.signedIn = true;
    return Response.json({ user: server.signedIn ? ada : null });
  });
});

afterEach(() => vi.unstubAllGlobals());

it("signs out at once when the server can be reached", async () => {
  await logout();
  expect(server.calls).toEqual(['logout {"everywhere":false}']);
  expect(unfinishedSignOut()).toBeNull();
  expect(cachedUser()).toBeNull();
});

it("stays signed out after signing out offline, and tells the server later", async () => {
  server.reachable = false;
  await logout(true);
  expect(server.signedIn).toBe(true);
  expect(await fetchMe()).toBeNull();

  server.reachable = true;
  expect(await fetchMe()).toBeNull();
  expect(server.calls).toEqual(['logout {"everywhere":true}', "me"]);
  expect(unfinishedSignOut()).toBeNull();
});

it("stays signed out while the server refuses the sign-out", async () => {
  vi.stubGlobal("fetch", async (path: string) =>
    path.endsWith("/logout") ? Response.json({}, { status: 500 }) : Response.json({ user: ada }),
  );
  await logout();
  expect(await fetchMe()).toBeNull();
  expect(cachedUser()).toBeNull();
});

it("ends the old session before starting a new one, not after", async () => {
  server.reachable = false;
  await logout();
  server.reachable = true;
  await Promise.all([finishSignOut(), login("ada@example.com", "correct horse")]);
  expect(server.calls.map((c) => c.split(" ")[0])).toEqual(["logout", "login"]);
  expect(await fetchMe()).toEqual(ada);
});

it("notices when another tab signs out or changes the account", () => {
  const changed = vi.fn();
  const stop = onAccountChange(ada, changed);
  /** What the browser does here after another tab wrote to local storage. */
  const otherTab = (write: () => void, key = "nook:user") => {
    changed.mockClear();
    write();
    window.dispatchEvent(new StorageEvent("storage", { key }));
    return changed.mock.calls.length;
  };
  expect(otherTab(() => cacheUser({ ...ada, name: "Ada King" }))).toBe(0);
  expect(otherTab(() => localStorage.setItem("nook:theme", "dark"), "nook:theme")).toBe(0);
  expect(otherTab(() => cacheUser({ id: "2", email: "grace@example.com", name: "Grace" }))).toBe(1);
  expect(otherTab(() => cacheUser(null))).toBe(1);
  stop();
  expect(otherTab(() => cacheUser(null))).toBe(0);
});
