"use client";

import { useMemo } from "react";
import { attachmentImages } from "@/lib/attachments/refs";
import { AttachmentImage } from "../attachment-image";

/**
 * Thumbnails of the images in a note, for write mode, where the text itself
 * can only show each image's Markdown.
 */
export function NoteImages({ content, onOpen }: { content: string; onOpen: () => void }) {
  const images = useMemo(() => attachmentImages(content), [content]);
  if (images.length === 0) return null;
  return (
    <ul aria-label="Images in this note" className="mt-3 flex gap-2 overflow-x-auto p-1">
      {images.map(({ id, alt }) => (
        <li key={id} className="shrink-0">
          <button
            type="button"
            onClick={onOpen}
            aria-label={`${alt || "Image"}: show in preview`}
            title="Show in preview"
            className="flex h-28 min-w-16 items-center justify-center overflow-hidden rounded-lg border border-border bg-surface-2 hover:border-accent [&_img]:h-full [&_img]:w-auto [&_img]:max-w-64 [&_img]:object-cover"
          >
            <AttachmentImage id={id} alt={alt} />
          </button>
        </li>
      ))}
    </ul>
  );
}
