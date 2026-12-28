"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, PartyPopper, Pause, SkipForward, Undo2 } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { Markdown } from "@/components/markdown";
import { useStudyData } from "@/components/study/use-study-data";
import { Button, IconButton, Spinner, cn } from "@/components/ui";
import { useNow } from "@/components/use-now";
import { usePageKeys } from "@/components/use-page-keys";
import { answerCard, skipCard, undoAnswer } from "@/lib/actions";
import { update } from "@/lib/local/repo";
import type { Card, Rating } from "@/lib/model";
import { schedulerConfigFor, studyQueue } from "@/lib/srs/deck-options";
import { nextCard, noteQueue } from "@/lib/srs/queue";
import { ignoreForPageShortcuts, reviewShortcut } from "@/lib/shortcuts";
import { RATING_LABELS, formatInterval, previewIntervals } from "@/lib/srs/scheduler";
import { displayTitle, excerpt } from "@/lib/text";

export function ReviewScreen() {
  return (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
      <ReviewSession />
    </Suspense>
  );
}

const RATING_STYLE: Record<Rating, string> = {
  1: "border-danger/40 hover:bg-danger-soft",
  2: "border-border hover:bg-surface-2",
  3: "border-accent/50 hover:bg-accent-soft",
  4: "border-border hover:bg-surface-2",
};

/** Whether a key was pressed on a button or link other than `own`. */
function onOtherControl(target: EventTarget | null, own: HTMLElement | null): boolean {
  const control = target instanceof Element ? target.closest("a, button, summary") : null;
  // The link that led here can keep focus for a moment after its screen is hidden; it does not count.
  return control !== null && control !== own && control.getClientRects().length > 0;
}

function ReviewSession() {
  const { db, settings } = useApp();
  const params = useSearchParams();
  const deckId = params.get("deck");
  const noteId = params.get("note");
  const { decks, cards, logs, loaded } = useStudyData();
  const tick = useNow(15_000);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const [answered, setAnswered] = useState(0);
  const [history, setHistory] = useState<{ before: Card; logId: string | null }[]>([]); // no log: skipped or suspended
  /** What happened to the card just set aside. Not a toast: that would cover the buttons. */
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const shownAt = useRef(0);
  const question = useRef<HTMLDivElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLHeadingElement>(null);
  const showButton = useRef<HTMLButtonElement>(null);
  /** Set by the person's own actions, so focus is not taken when the page opens. */
  const moveFocus = useRef(false);
  const started = useRef(false);
  /** The card last answered or set aside. It stays on screen until the list is read again, and must not be acted on twice. */
  const handled = useRef<Card | null>(null);

  const note = useLiveQuery(async () => (noteId ? await db.notes.get(noteId) : undefined), [db, noteId]);
  const back =
    note && note.deletedAt === null
      ? { href: `/app/notes?id=${note.id}`, label: "Note", long: "Back to note" }
      : { href: "/app/study", label: "Study", long: "Back to decks" };
  const deck = deckId ? decks.find((d) => d.id === deckId) : undefined;
  const queue = useMemo(
    () =>
      noteId ? noteQueue(cards, noteId, tick) : studyQueue(decks, cards, logs, tick, settings.limits, deckId),
    [decks, cards, logs, tick, settings.limits, deckId, noteId],
  );
  const current = nextCard(queue.cards, tick);
  const currentId = current?.id;
  const revealed = revealedId !== null && revealedId === currentId;
  const setRevealed = useCallback(
    (v: boolean) => {
      moveFocus.current = true;
      setRevealedId(v && currentId ? currentId : null);
    },
    [currentId],
  );

  // Leaving the page only hides it, so start afresh on the next visit: no
  // progress, undo or revealed answer carried over from this session.
  useEffect(
    () => () => {
      setRevealedId(null);
      setAnswered(0);
      setHistory([]);
      setNotice("");
      moveFocus.current = false;
      started.current = false;
    },
    [deckId, noteId],
  );

  useEffect(() => {
    shownAt.current = performance.now();
  }, [currentId]);

  // The buttons change with every step, and take focus with them when they go.
  // Move it to what is new instead, so screen readers read out the answer, then
  // the next question. The next card can arrive a moment after the answer is
  // saved and replace the element focused first, hence the check for the body.
  useEffect(() => {
    if (moveFocus.current) started.current = true;
    else if (!started.current || document.activeElement !== document.body) return;
    moveFocus.current = false;
    (revealed ? answer : currentId ? question : done).current?.focus({ preventScroll: true });
  }, [currentId, revealed, answered]);

  // Each card follows its own deck's learning steps, also in an all-decks session.
  const currentDeck = current ? decks.find((d) => d.id === current.deckId) : undefined;
  const config = useMemo(() => schedulerConfigFor(currentDeck), [currentDeck]);
  const previews = useMemo(
    () => (current ? previewIntervals(current, tick, config) : null),
    [current, tick, config],
  );

  /**
   * One save at a time. If it fails (no space left on the device, for example)
   * nothing has changed, so the card stays and the buttons work again.
   */
  const saving = useCallback(async (save: () => Promise<void>) => {
    setBusy(true);
    try {
      await save();
    } catch (err) {
      console.error(err);
      moveFocus.current = false;
      setNotice("Could not be saved. Try again or free up space.");
    } finally {
      setBusy(false);
    }
  }, []);

  const rate = useCallback(
    async (rating: Rating) => {
      if (!current || !revealed || busy || current === handled.current) return;
      const before = current;
      await saving(async () => {
        const { logId } = await answerCard(db, before, rating, performance.now() - shownAt.current, Date.now(), config);
        handled.current = before;
        setHistory((h) => [...h.slice(-19), { before, logId }]);
        setAnswered((n) => n + 1);
        setNotice("");
        // The last card left can come straight back; ask it again, answer hidden.
        // Only this card: the next one may be on screen, and shown, by now.
        setRevealedId((id) => (id === before.id ? null : id));
        moveFocus.current = true;
        shownAt.current = performance.now();
      });
    },
    [current, revealed, busy, saving, db, config],
  );

  /** Takes the card out of the session without an answer. */
  const setAside = useCallback(
    async (how: "skip" | "suspend") => {
      if (!current || busy || current === handled.current) return;
      await saving(async () => {
        // Before saving: the next card can be on screen before the save returns.
        moveFocus.current = true;
        if (how === "skip") await skipCard(db, current);
        else await update(db, "cards", current.id, { suspended: true });
        handled.current = current;
        setHistory((h) => [...h.slice(-19), { before: current, logId: null }]);
        // Undo brings the card back as a question.
        setRevealedId((id) => (id === current.id ? null : id));
        setNotice(`${how === "skip" ? "Skipped until tomorrow" : "Suspended"}: ${excerpt(current.front, 80)}`);
      });
    },
    [current, busy, saving, db],
  );

  const undo = useCallback(async () => {
    const last = history.at(-1);
    if (!last || busy) return;
    await saving(async () => {
      moveFocus.current = true;
      await undoAnswer(db, last.before, last.logId);
      setHistory((h) => h.slice(0, -1));
      setNotice("");
      if (last.logId) setAnswered((n) => Math.max(0, n - 1));
    });
  }, [history, busy, saving, db]);

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (ignoreForPageShortcuts(e.target)) return;
      const action = reviewShortcut(e, revealed);
      if (!action) return;
      // Space and Enter also press buttons and follow links: a rating, Undo, or a link in the card.
      if ((e.key === " " || e.key === "Enter") && onOtherControl(e.target, showButton.current)) return;
      e.preventDefault();
      if (e.repeat) return; // a key held down acts once, not on card after card
      if (action.type === "reveal") setRevealed(true);
      else if (action.type === "rate") void rate(action.rating);
      else if (action.type === "undo") void undo();
      else void setAside(action.type);
    },
    [revealed, rate, undo, setAside, setRevealed],
  );
  usePageKeys(onKey);

  if (!loaded) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const remaining = queue.counts.new + queue.counts.learning + queue.counts.review;
  const progress = answered + remaining === 0 ? 1 : answered / (answered + remaining);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-4 sm:px-8 sm:py-6">
      <div className="flex items-center gap-3">
        <Link href={back.href} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
          <ArrowLeft size={16} /> {back.label}
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-center text-sm font-medium">
          <span className="sr-only">Review: </span>
          {noteId ? (note ? displayTitle(note.title, note.content) : "Cards from a note") : (deck?.name ?? "All decks")}
        </h1>
        <Button size="sm" variant="ghost" onClick={() => void undo()} disabled={history.length === 0} title="Undo (Z)">
          <Undo2 size={14} /> Undo
        </Button>
      </div>
      <div className="mt-3 flex items-center gap-3 text-xs text-muted">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Session progress">
          <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${progress * 100}%` }} />
        </div>
        <span className="sr-only">
          Left: {queue.counts.new} new, {queue.counts.learning} learning, {queue.counts.review} due
        </span>
        <span className="tabular-nums" title="New · Learning · Due" aria-hidden="true">
          <span className="text-blue-600 dark:text-blue-400">{queue.counts.new}</span> ·{" "}
          <span className="text-warning">{queue.counts.learning}</span> ·{" "}
          <span className="text-success">{queue.counts.review}</span>
        </span>
      </div>

      <p role="status" className="mt-2 h-4 truncate text-center text-xs text-muted">
        {notice}
      </p>

      {!current ? (
        <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
          <div className="mb-4 rounded-2xl bg-accent-soft p-4 text-accent">
            <PartyPopper size={28} />
          </div>
          <h2 ref={done} tabIndex={-1} className="text-xl font-semibold outline-none">
            {answered > 0 || history.length > 0 ? "Session complete" : "Nothing due right now"}
          </h2>
          <p className="mt-2 max-w-sm text-sm text-muted">
            {answered > 0
              ? `You reviewed ${answered} card${answered === 1 ? "" : "s"}. Come back tomorrow to keep your streak going.`
              : history.length > 0
                ? "Nothing else is due today. Skipped cards come back tomorrow, suspended ones when you resume them."
                : "You're all caught up. New cards and reviews will appear here when they're due."}
          </p>
          <Link href={back.href} className="mt-6 inline-flex h-10 items-center rounded-lg border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-2">
            {back.long}
          </Link>
        </div>
      ) : (
        <>
          <div key={current.id} className="animate-flip-in mt-2 flex flex-1 flex-col rounded-2xl border border-border bg-surface shadow-sm">
            <div className="flex items-center justify-between px-5 pt-4 text-xs text-muted">
              <span className="capitalize">{current.state === "relearning" ? "Relearning" : current.state}</span>
              <div className="-mr-2 flex items-center gap-1">
                {current.lapses > 0 && <span className="mr-1">{current.lapses} lapse{current.lapses === 1 ? "" : "s"}</span>}
                <IconButton label="Skip until tomorrow" title="Skip until tomorrow (S)" disabled={busy} onClick={() => void setAside("skip")}>
                  <SkipForward size={15} />
                </IconButton>
                <IconButton label="Suspend card" title="Suspend card (X)" disabled={busy} onClick={() => void setAside("suspend")}>
                  <Pause size={15} />
                </IconButton>
              </div>
            </div>
            <div className="flex flex-1 flex-col justify-center px-6 py-8 sm:px-10">
              <div ref={question} tabIndex={-1} role="group" aria-label="Question" className="outline-none">
                <Markdown source={current.front} className="prose-nook text-center text-xl" />
              </div>
              {revealed && (
                <>
                  <hr className="my-6 border-border" />
                  <div ref={answer} tabIndex={-1} role="group" aria-label="Answer" className="outline-none">
                    <Markdown source={current.back} className="prose-nook animate-flip-in text-center text-lg" />
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="sticky bottom-16 mt-4 pb-2 md:bottom-0">
            {!revealed ? (
              <Button ref={showButton} variant="primary" className="h-12 w-full text-base" onClick={() => setRevealed(true)}>
                Show answer <kbd className="ml-2 hidden rounded border border-white/30 px-1.5 text-xs sm:inline">Space</kbd>
              </Button>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                {([1, 2, 3, 4] as Rating[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    disabled={busy}
                    onClick={() => void rate(r)}
                    className={cn(
                      "flex flex-col items-center rounded-xl border bg-surface py-2.5 text-sm font-medium transition-colors disabled:opacity-50",
                      RATING_STYLE[r],
                    )}
                  >
                    {RATING_LABELS[r]}
                    <span className="text-xs font-normal text-muted">
                      {previews ? formatInterval(previews[r]) : ""}
                      <span className="hidden sm:inline"> · {r}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
