"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { Download, FileArchive, FileText, FolderOpen, ImageOff, LogOut, Monitor, Moon, RefreshCw, Sun, Upload } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/toast";
import { Button, Card, Input, Modal, Spinner, cn } from "@/components/ui";
import {
  BackupError,
  createBackup,
  notesToMarkdownZip,
  parseBackup,
  restoreBackup,
} from "@/lib/backup/backup";
import { describeImport, importNotes, parseImportSources, readFiles } from "@/lib/import/markdown";
import { MAX_ACCOUNT_IMAGE_BYTES } from "@/lib/attachments/image";
import { imagesFor, removeUnusedAttachments } from "@/lib/attachments/store";
import { live } from "@/lib/local/repo";
import { relativeTime } from "@/lib/text";

function download(data: BlobPart, name: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const stamp = () => new Date().toISOString().slice(0, 10);

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="font-semibold">{title}</h2>
      {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      <div className="mt-4">{children}</div>
    </Card>
  );
}

export function SettingsScreen() {
  const { db, user, sync, settings, updateSettings, signOut } = useApp();
  const notify = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const markdownFiles = useRef<HTMLInputElement>(null);
  const markdownFolder = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmSignOut, setConfirmSignOut] = useState<null | { everywhere: boolean }>(null);

  const images = useLiveQuery(async () => {
    const all = await live(db, "attachments");
    return { count: all.length, bytes: all.reduce((n, a) => n + a.size, 0) };
  }, [db]);

  async function cleanUpImages() {
    setBusy("images");
    try {
      const removed = await removeUnusedAttachments(db);
      notify(removed ? `Removed ${removed} unused image${removed === 1 ? "" : "s"}.` : "No unused images to remove.");
    } finally {
      setBusy(null);
    }
  }

  async function exportJson() {
    setBusy("json");
    try {
      const backup = await createBackup(db);
      download(JSON.stringify(backup), `nook-backup-${stamp()}.json`, "application/json");
    } catch {
      notify("The backup could not be made.", { tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function exportMarkdown() {
    setBusy("md");
    try {
      const [notes, notebooks, tags, links] = await Promise.all([
        live(db, "notes"),
        live(db, "notebooks"),
        live(db, "tags"),
        live(db, "noteTags"),
      ]);
      const names = new Map(tags.map((t) => [t.id, t.name]));
      const byNote = new Map<string, string[]>();
      for (const l of links) {
        const n = names.get(l.tagId);
        if (n) byNote.set(l.noteId, [...(byNote.get(l.noteId) ?? []), n]);
      }
      const images = await imagesFor(db, notes.map((n) => n.content));
      const zip = notesToMarkdownZip(notes, notebooks, byNote, images);
      download(zip as BlobPart, `nook-notes-${stamp()}.zip`, "application/zip");
    } catch {
      notify("The notes could not be exported.", { tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function importBackup(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy("import");
    try {
      const backup = parseBackup(await file.text());
      const summary = await restoreBackup(db, backup);
      const left = backup.damaged > 0 ? ` ${backup.damaged} damaged item${backup.damaged === 1 ? " was" : "s were"} left out.` : "";
      notify(`Restored: ${summary.added} added, ${summary.updated} updated, ${summary.skipped} already up to date.${left}`, {
        tone: left ? "info" : "success",
      });
    } catch (err) {
      notify(err instanceof BackupError ? err.message : "That file could not be restored.", { tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function importMarkdown(e: ChangeEvent<HTMLInputElement>, source: "md-files" | "md-folder") {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length === 0) return;
    setBusy(source);
    try {
      const { notes, skipped } = parseImportSources(await readFiles(files));
      const summary = await importNotes(db, notes, { skipped });
      notify(describeImport(summary), { tone: summary.notes + summary.completed > 0 ? "success" : "info" });
    } catch {
      notify("Those files could not be imported.", { tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  function requestSignOut(everywhere: boolean) {
    if (sync.pending > 0) setConfirmSignOut({ everywhere });
    else void signOut({ everywhere });
  }

  const themes = [
    { value: "system", label: "System", icon: Monitor },
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
  ] as const;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-6 sm:px-8 sm:py-10">
      <h1 className="font-serif text-3xl tracking-tight">Settings</h1>

      <Section title="Account">
        <dl className="grid grid-cols-[6rem_1fr] gap-y-2 text-sm">
          <dt className="text-muted">Name</dt>
          <dd>{user.name}</dd>
          <dt className="text-muted">Email</dt>
          <dd className="truncate">{user.email}</dd>
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => requestSignOut(false)}>
            <LogOut size={15} /> Sign out
          </Button>
          <Button variant="ghost" onClick={() => requestSignOut(true)}>
            Sign out of all devices
          </Button>
        </div>
      </Section>

      <Section title="Sync" description="Nook keeps everything on this device and syncs changes with your account in the background.">
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div>
            <p>
              {sync.state === "offline"
                ? "You're offline. Changes are saved on this device."
                : sync.state === "error"
                  ? (sync.error ?? "Sync ran into a problem.")
                  : sync.lastSyncedAt
                    ? `Last synced ${relativeTime(sync.lastSyncedAt)}.`
                    : "Not synced yet."}
            </p>
            <p className="text-muted">
              {sync.pending === 0 ? "Everything is up to date." : `${sync.pending} change${sync.pending === 1 ? "" : "s"} waiting to upload.`}
            </p>
          </div>
          <Button onClick={() => void sync.syncNow()} disabled={sync.state === "syncing"}>
            <RefreshCw size={15} className={cn(sync.state === "syncing" && "animate-spin")} /> Sync now
          </Button>
        </div>
        {images && images.count > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm">
            <div>
              <p className="font-medium">Images</p>
              <p className="text-muted">
                {images.count} image{images.count === 1 ? "" : "s"}, {(images.bytes / 1_000_000).toFixed(1)} of{" "}
                {MAX_ACCOUNT_IMAGE_BYTES / 1_000_000} MB. Images no longer used in any note, its version history or a card
                can be removed a day after they were added.
              </p>
            </div>
            <Button onClick={() => void cleanUpImages()} disabled={busy !== null}>
              {busy === "images" ? <Spinner /> : <ImageOff size={15} />} Remove unused images
            </Button>
          </div>
        )}
      </Section>

      <Section title="Appearance">
        <div className="inline-flex rounded-lg border border-border p-0.5" role="radiogroup" aria-label="Theme">
          {themes.map(({ value, label, icon: Icon }) => (
            <label
              key={value}
              className={cn(
                "relative inline-flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-sm outline-offset-2 outline-accent has-focus-visible:outline-2",
                settings.theme === value ? "bg-surface-2 font-medium" : "text-muted",
              )}
            >
              <input
                type="radio"
                name="theme"
                value={value}
                checked={settings.theme === value}
                onChange={() => updateSettings({ theme: value })}
                className="sr-only"
              />
              <Icon size={15} /> {label}
            </label>
          ))}
        </div>
      </Section>

      <Section title="Study" description="Daily limits for studying all decks together, and the default for each deck. A deck can set its own limits in its settings.">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">New cards per day</span>
            <Input
              type="number"
              min={0}
              max={9999}
              value={settings.limits.newPerDay}
              onChange={(e) =>
                updateSettings({ limits: { ...settings.limits, newPerDay: Math.max(0, Math.min(9999, Number(e.target.value) || 0)) } })
              }
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">Reviews per day</span>
            <Input
              type="number"
              min={0}
              max={9999}
              value={settings.limits.reviewsPerDay}
              onChange={(e) =>
                updateSettings({ limits: { ...settings.limits, reviewsPerDay: Math.max(0, Math.min(9999, Number(e.target.value) || 0)) } })
              }
            />
          </label>
        </div>
      </Section>

      <Section title="Import, export and backup" description="Your data is yours. Bring it in or download it any time; nothing is locked in.">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <p className="font-medium">Import Markdown</p>
              <p className="text-muted">
                .md files, a folder (such as an Obsidian vault) or a zip. Folders become notebooks; front matter titles, tags and
                dates are kept, and so are images the notes show, if they come along.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button aria-label="Import Markdown files" onClick={() => markdownFiles.current?.click()} disabled={busy !== null}>
                {busy === "md-files" ? <Spinner /> : <FileText size={15} />} Files
              </Button>
              <Button aria-label="Import Markdown folder" onClick={() => markdownFolder.current?.click()} disabled={busy !== null}>
                {busy === "md-folder" ? <Spinner /> : <FolderOpen size={15} />} Folder
              </Button>
            </div>
            <input
              ref={markdownFiles}
              type="file"
              multiple
              accept=".md,.markdown,.mdown,.txt,.zip,text/markdown,text/plain,application/zip,.png,.jpg,.jpeg,.gif,.webp,.avif"
              className="hidden"
              aria-label="Markdown files to import"
              onChange={(e) => void importMarkdown(e, "md-files")}
            />
            <input
              ref={markdownFolder}
              type="file"
              // Non-standard but supported by every current browser for picking a folder.
              {...{ webkitdirectory: "" }}
              className="hidden"
              aria-label="Folder of Markdown notes to import"
              onChange={(e) => void importMarkdown(e, "md-folder")}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <div className="text-sm">
              <p className="font-medium">Full backup (JSON)</p>
              <p className="text-muted">Notes with their version history, images, notebooks, tags, decks, cards, review history and saved links.</p>
            </div>
            <Button aria-label="Download full backup (JSON)" onClick={() => void exportJson()} disabled={busy !== null}>
              {busy === "json" ? <Spinner /> : <Download size={15} />} Download
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <div className="text-sm">
              <p className="font-medium">Notes as Markdown (zip)</p>
              <p className="text-muted">One .md file per note, in notebook folders, with images alongside, readable by other apps.</p>
            </div>
            <Button aria-label="Download notes as Markdown (zip)" onClick={() => void exportMarkdown()} disabled={busy !== null}>
              {busy === "md" ? <Spinner /> : <FileArchive size={15} />} Download
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <div className="text-sm">
              <p className="font-medium">Restore from backup</p>
              <p className="text-muted">Merges a Nook backup into your data. Newer edits are never overwritten.</p>
            </div>
            <Button aria-label="Choose file to restore from backup" onClick={() => fileInput.current?.click()} disabled={busy !== null}>
              {busy === "import" ? <Spinner /> : <Upload size={15} />} Choose file
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              aria-label="Backup file to restore"
              onChange={(e) => void importBackup(e)}
            />
          </div>
        </div>
      </Section>

      <Section title="Install Nook" description="Add Nook to your home screen or dock to use it like an app, with full offline support.">
        <p className="text-sm text-muted">
          In Chrome or Edge, use the install icon in the address bar. On iPhone or iPad, tap Share, then “Add to Home Screen”.
        </p>
      </Section>

      <Modal
        open={confirmSignOut !== null}
        onClose={() => setConfirmSignOut(null)}
        title="Changes haven't synced yet"
        footer={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setConfirmSignOut(null)}>
              Stay signed in
            </Button>
            <Button variant="danger" onClick={() => void signOut(confirmSignOut ?? undefined)}>
              Sign out anyway
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          {sync.pending} change{sync.pending === 1 ? " has" : "s have"} not reached your account yet. Signing out removes this
          device&apos;s copy, so those changes would be lost. Connect to the internet and sync first, or download a backup.
        </p>
      </Modal>
    </div>
  );
}
