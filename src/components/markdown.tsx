"use client";

import Link from "next/link";
import { memo } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";

const WIKI_PREFIX = "#wiki:";

/** Turns [[Note title]] and [[Note title|label]] into internal links. */
function linkWikiRefs(md: string): string {
  return md.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, label?: string) => {
    const text = (label ?? target).replace(/([[\]])/g, "\\$1");
    return `[${text}](${WIKI_PREFIX}${encodeURIComponent(target.trim())})`;
  });
}

/**
 * Renders Markdown (GitHub flavoured: tables, task lists, strikethrough).
 * Raw HTML in notes is shown as text, never executed.
 */
export const Markdown = memo(function Markdown({
  source,
  className = "prose-nook",
  resolveWiki,
}: {
  source: string;
  className?: string;
  /** Maps a [[wiki link]] title to an app URL, or null if no note matches. */
  resolveWiki?: (title: string) => string | null;
}) {
  return (
    <div className={className}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => (url.startsWith(WIKI_PREFIX) ? url : defaultUrlTransform(url))}
        components={{
          a({ href, children }) {
            if (href?.startsWith(WIKI_PREFIX)) {
              const title = decodeURIComponent(href.slice(WIKI_PREFIX.length));
              const target = resolveWiki?.(title);
              return target ? (
                <Link href={target} className="!no-underline rounded bg-accent-soft px-1">
                  {children}
                </Link>
              ) : (
                <span className="rounded border border-dashed border-border px-1 text-muted" title="No note with this title yet">
                  {children}
                </span>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                {children}
              </a>
            );
          },
        }}
      >
        {linkWikiRefs(source)}
      </ReactMarkdown>
    </div>
  );
});
