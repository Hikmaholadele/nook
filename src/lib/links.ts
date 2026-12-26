import type { SearchHit } from "./search/index";

/** Where a search result opens. */
export function hitHref(hit: Pick<SearchHit, "kind" | "id">): string {
  switch (hit.kind) {
    case "note":
      return `/app/notes?id=${hit.id}`;
    case "bookmark":
      return `/app/bookmarks?id=${hit.id}`;
    case "card":
      return `/app/study/deck?card=${hit.id}`;
  }
}

/** The sign-in page, set to come back to the app page that asked for it. */
export function signInHref(path: string): string {
  return path === "/app" ? "/login" : `/login?next=${encodeURIComponent(path)}`;
}

/** Where to go after signing in. Only pages of the app count, so a link cannot send people to another site. */
export function returnPath(search: string): string {
  const next = new URLSearchParams(search).get("next");
  const base = "http://nook.invalid";
  if (!next || !URL.canParse(next, base)) return "/app";
  const url = new URL(next, base);
  const inApp = url.origin === base && (url.pathname === "/app" || url.pathname.startsWith("/app/"));
  return inApp ? url.pathname + url.search : "/app";
}
