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
