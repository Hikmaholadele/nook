export interface SharedLink {
  url: string;
  title: string;
  description: string;
}

/** The web address in a piece of text, without the punctuation that follows it. */
function findUrl(text: string): string | null {
  let url = /https?:\/\/[^\s<>"“”]+/i.exec(text)?.[0].replace(/[.,;:!?'’*]+$/, "");
  // "(see https://example.com)", but not "https://en.wikipedia.org/wiki/Nook_(company)".
  while (url?.endsWith(")") && url.split(")").length > url.split("(").length) {
    url = url.slice(0, -1).replace(/[.,;:!?'’*]+$/, "");
  }
  return url && URL.canParse(url) ? url : null;
}

/** Cuts text to a length without leaving half of an emoji at the end. */
const cut = (text: string, max: number) => (text.length > max ? text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "") : text);

/**
 * What another app shared with Nook (`share_target` in the manifest), as the
 * fields of a saved link. Null if the address of the page holds nothing shared.
 *
 * Android has no field for links, so most apps send the address inside the text.
 */
export function sharedLink(params: Pick<URLSearchParams, "get">): SharedLink | null {
  const [url, text, title] = ["url", "text", "title"].map((name) => params.get(name)?.trim() ?? "");
  if (!url && !text && !title) return null;

  const link = findUrl(url) ?? findUrl(text) ?? findUrl(title);
  const without = (s: string) => (link ? s.replace(link, "").trim() : s);
  const name = without(title);
  const rest = without(text);
  return {
    url: link ?? url,
    title: cut(name, 500),
    description: rest === name ? "" : cut(rest, 5_000),
  };
}
