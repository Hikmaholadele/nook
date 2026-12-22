"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { ImageOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useDb } from "./app-provider";

/** An image stored in Nook, shown from the copy on this device. */
export function AttachmentImage({ id, alt }: { id: string; alt: string }) {
  const db = useDb();
  const found = useLiveQuery(async () => {
    const [record, held] = await Promise.all([db.attachments.get(id), db.files.where("id").equals(id).count()]);
    return { record, held: held > 0 };
  }, [db, id]);
  const record = found?.record;
  const type = record?.type;
  // The bytes for an id never change, so they are read once, not in the live query.
  const ready = record?.deletedAt === null && found?.held === true;
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    void db.files.get(id).then((file) => {
      if (!file || cancelled) return;
      objectUrl = URL.createObjectURL(new Blob([file.data], { type }));
      setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [db, id, type, ready]);

  if (url && ready) {
    // eslint-disable-next-line @next/next/no-img-element -- a local blob URL; there is nothing to optimise
    return <img src={url} alt={alt} width={record?.width} height={record?.height} className="h-auto" />;
  }
  if (!found || ready) return null;
  const waiting = record?.deletedAt === null;
  return (
    <span
      role="img"
      aria-label={`${alt || "Image"} (${waiting ? "not downloaded yet" : "not available"})`}
      className="inline-flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted"
    >
      <ImageOff size={16} aria-hidden /> {alt || "Image"}: {waiting ? "not downloaded yet" : "not available"}
    </span>
  );
}
