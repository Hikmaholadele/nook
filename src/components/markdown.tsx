"use client";

import Link from "next/link";
import { memo } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { attachmentIdFromUrl } from "@/lib/attachments/refs";
import { rehypeTaskLines } from "@/lib/markdown/tasks";
import { replaceWikiLinks } from "@/lib/text";
import { AttachmentImage } from "./attachment-image";

const WIKI_PREFIX = "#wiki:";
const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [rehypeTaskLines];

/**
 * Turns [[Note title]] and [[Note title|label]] into internal links. Links never
 * span lines, so source line numbers stay valid for task toggling.
 */
export function linkWikiRefs(md: string): string {
  return replaceWikiLinks(md, (target, label) => {
    // Brackets would end the link early.
    const url = encodeURIComponent(target.toWellFormed()).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
    return `[${label.replace(/([[\]])/g, "\\$1")}](${WIKI_PREFIX}${url})`;
  });
}

/**
 * Renders Markdown (GitHub flavoured: tables, task lists, strikethrough).
 * Raw HTML in notes is shown as text, never executed.
 *
 * When `onToggleTask` is given, task list checkboxes become clickable and
 * report the 1-based source line of the clicked item.
 */
export const Markdown = memo(function Markdown({
  source,
  className = "prose-nook",
  resolveWiki,
  onToggleTask,
}: {
  source: string;
  className?: string;
  /** Maps a [[wiki link]] title to an app URL, or null if no note matches. */
  resolveWiki?: (title: string) => string | null;
  /** Called with the item's source line and new state when a task checkbox is clicked. */
  onToggleTask?: (line: number, checked: boolean) => void;
}) {
  return (
    <div className={className}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        urlTransform={(url, key) =>
          url.startsWith(WIKI_PREFIX) || (key === "src" && attachmentIdFromUrl(url)) ? url : defaultUrlTransform(url)
        }
        components={{
          img({ src, alt, title }) {
            const id = typeof src === "string" ? attachmentIdFromUrl(src) : null;
            if (id) return <AttachmentImage id={id} alt={alt ?? ""} />;
            // eslint-disable-next-line @next/next/no-img-element -- images from any site a note links to
            return <img src={src} alt={alt ?? ""} title={title} />;
          },
          input(props) {
            // GFM task checkboxes are the only inputs Markdown produces.
            const line = Number((props as Record<string, unknown>)["data-line"]);
            const label = props["aria-label"];
            if (props.type !== "checkbox" || !onToggleTask || !Number.isInteger(line) || line < 1) {
              return (
                <input type={props.type} checked={props.checked} disabled={props.disabled} aria-label={label} readOnly />
              );
            }
            return (
              <input
                type="checkbox"
                data-line={line}
                checked={Boolean(props.checked)}
                onChange={(e) => onToggleTask(line, e.target.checked)}
                aria-label={label}
                className="cursor-pointer"
              />
            );
          },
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
