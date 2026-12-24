"use client";

import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { describeChanges, eraseHistory, restoreText, undoErase, versionsOf } from "@/lib/note-versions";
import type { NoteText } from "@/lib/model";
import { displayTitle, wordCount } from "@/lib/text";
import { useDb } from "../app-provider";
import { Markdown } from "../markdown";
import { useToast } from "../toast";
import { Button, Modal, Spinner, cn } from "../ui";

const when = (ts: number) => new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Lists a note's earlier versions, shows one next to the current text, and restores it. */
export function VersionHistory({
  open,
  onClose,
  noteId,
  text,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  noteId: string;
  /** The text in the editor now. */
  text: NoteText;
  /** Saves what is still unsaved in the editor. */
  onSave: () => Promise<void>;
}) {
  const db = useDb();
  const notify = useToast();
  const versions = useLiveQuery(() => (open ? versionsOf(db, noteId) : undefined), [db, noteId, open]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [view, setView] = useState<"changes" | "text">("changes");
  const [busy, setBusy] = useState(false);
  const version = versions?.find((v) => v.id === chosen) ?? versions?.[0];
  const isCurrent = version !== undefined && version.title === text.title && version.content === text.content;

  function close() {
    setChosen(null);
    onClose();
  }

  async function restore() {
    if (!version) return;
    setBusy(true);
    try {
      await onSave();
      const replaced = await restoreText(db, noteId, version);
      close();
      if (replaced) {
        notify("Earlier version restored.", {
          action: { label: "Undo", run: () => void restoreText(db, noteId, replaced) },
        });
      }
    } catch {
      notify("The version could not be restored.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    const erased = await eraseHistory(db, [noteId]);
    close();
    notify("Version history deleted.", { action: { label: "Undo", run: () => void undoErase(db, erased) } });
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Version history"
      wide
      footer={
        version && (
          <>
            <Button variant="ghost" className="mr-auto" onClick={() => void clear()}>
              Delete history
            </Button>
            <Button variant="primary" disabled={isCurrent || busy} onClick={() => void restore()}>
              Restore this version
            </Button>
          </>
        )
      }
    >
      {!versions ? (
        <Spinner />
      ) : !version ? (
        <p className="text-sm text-muted">
          No earlier versions yet. As you edit this note, its earlier text is kept here every ten minutes or so, and
          whenever you delete a large part at once.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-[13rem_1fr]">
          <ul aria-label="Versions" className="max-h-40 space-y-1 overflow-y-auto sm:max-h-[60vh]">
            {versions.map((v) => {
              const words = wordCount(v.content);
              return (
                <li key={v.id}>
                  <button
                    type="button"
                    aria-pressed={v.id === version.id}
                    onClick={() => setChosen(v.id)}
                    className={cn(
                      "w-full rounded-lg px-3 py-2 text-left text-sm",
                      v.id === version.id ? "bg-accent-soft" : "hover:bg-surface-2",
                    )}
                  >
                    <span className="block font-medium">{when(v.savedAt)}</span>
                    <span className="block text-xs text-muted">
                      {words} word{words === 1 ? "" : "s"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <section aria-label={`Version from ${when(version.savedAt)}`} className="min-w-0">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="min-w-0 truncate font-serif text-lg font-medium">
                {displayTitle(version.title, version.content)}
              </h3>
              <div role="group" aria-label="Show" className="flex shrink-0 rounded-lg border border-border p-0.5 text-xs">
                {(["changes", "text"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={view === v}
                    onClick={() => setView(v)}
                    className={cn("rounded-md px-2 py-1", view === v ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}
                  >
                    {v === "changes" ? "Changes" : "Full text"}
                  </button>
                ))}
              </div>
            </div>
            {view === "text" ? <Markdown source={version.content} /> : <Changes from={version} to={text} />}
          </section>
        </div>
      )}
    </Modal>
  );
}

function Changes({ from, to }: { from: NoteText; to: NoteText }) {
  const rows = useMemo(() => describeChanges(from.content, to.content), [from.content, to.content]);
  const renamed = from.title !== to.title;
  if (rows.length === 0 && !renamed) return <p className="text-sm text-muted">This is the same as the note now.</p>;
  return (
    <>
      <p className="mb-2 text-xs text-muted">What has changed in the note since this version.</p>
      {renamed && (
        <p className="mb-2 text-sm">
          Title: <del className="text-danger">{from.title || "Untitled"}</del>{" "}
          <ins className="text-success no-underline">{to.title || "Untitled"}</ins>
        </p>
      )}
      {rows.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border font-mono text-xs leading-6">
          {rows.map((row, i) => {
            if (row.type === "skipped") {
              return (
                <div key={i} className="bg-surface-2 px-3 text-muted">
                  {row.count} unchanged lines
                </div>
              );
            }
            const Line = row.type === "added" ? "ins" : row.type === "removed" ? "del" : "div";
            return (
              <Line
                key={i}
                className={cn(
                  "flex gap-2 whitespace-pre-wrap px-3 no-underline [overflow-wrap:anywhere]",
                  row.type === "added" && "bg-accent-soft",
                  row.type === "removed" && "bg-danger-soft",
                )}
              >
                <span aria-hidden="true" className="w-2 shrink-0 select-none text-muted">
                  {row.type === "added" ? "+" : row.type === "removed" ? "−" : ""}
                </span>
                <span className="min-w-0">
                  {row.type !== "same" && <span className="sr-only">{row.type === "added" ? "Added: " : "Removed: "}</span>}
                  {row.text || "\u00a0"}
                </span>
              </Line>
            );
          })}
        </div>
      )}
    </>
  );
}
