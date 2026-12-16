"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState, type KeyboardEvent } from "react";
import { ArrowLeft, Brain, FileText, Pause, Pencil, Play, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { Markdown } from "@/components/markdown";
import { useStudyData } from "@/components/study/use-study-data";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, EmptyState, IconButton, Input, Modal, Spinner, Textarea, cn } from "@/components/ui";
import { useNow } from "@/components/use-now";
import { createCards, deleteDeck, resetCard } from "@/lib/actions";
import { expandCloze } from "@/lib/cards/cloze";
import type { ExtractedCard } from "@/lib/cards/extract";
import { remove, update } from "@/lib/local/repo";
import type { Card as CardRecord, Deck, DeckOptions } from "@/lib/model";
import { MAX_STEPS, formatSteps, parseSteps } from "@/lib/srs/deck-options";
import type { StudyLimits } from "@/lib/srs/queue";
import { DEFAULT_CONFIG, formatInterval } from "@/lib/srs/scheduler";
import { stripMarkdown } from "@/lib/text";

export function DeckScreen() {
  return (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
      <DeckView />
    </Suspense>
  );
}

function DeckView() {
  const { db, settings } = useApp();
  const router = useRouter();
  const notify = useToast();
  const params = useSearchParams();
  const { decks, cards, loaded } = useStudyData();
  const now = useNow();
  const cardParam = params.get("card");
  const deckId = params.get("id") ?? cards.find((c) => c.id === cardParam)?.deckId ?? null;
  const deck = decks.find((d) => d.id === deckId);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<CardRecord | "new" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openedFromParam, setOpenedFromParam] = useState(false);

  const deckCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards
      .filter((c) => c.deckId === deckId)
      .filter((c) => !q || `${c.front}\n${c.back}`.toLowerCase().includes(q))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [cards, deckId, query]);

  if (cardParam && !openedFromParam && loaded) {
    const target = cards.find((c) => c.id === cardParam);
    if (target) {
      setOpenedFromParam(true);
      setEditing(target);
    }
  }

  if (!loaded) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (!deck) {
    return (
      <EmptyState title="Deck not found" action={<Link href="/app/study" className="text-accent hover:underline">Back to Study</Link>}>
        It may have been deleted on another device.
      </EmptyState>
    );
  }

  function dueLabel(c: CardRecord) {
    if (c.suspended) return "Suspended";
    if (c.state === "new") return "New";
    if (c.due <= now) return "Due now";
    return `Due in ${formatInterval(c.due - now)}`;
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-8 sm:py-10">
      <Link href="/app/study" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft size={16} /> Study
      </Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate font-serif text-3xl tracking-tight">{deck.name}</h1>
          {deck.description && <p className="mt-1 text-sm text-muted">{deck.description}</p>}
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setSettingsOpen(true)}>
            <Pencil size={15} /> Edit
          </Button>
          <Button onClick={() => setEditing("new")}>
            <Plus size={16} /> Add card
          </Button>
          <Link
            href={`/app/study/review?deck=${deck.id}`}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-hover"
          >
            <Brain size={16} /> Study
          </Link>
        </div>
      </div>

      <div className="mt-6">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Filter ${deckCards.length} cards`} aria-label="Filter cards" />
      </div>

      {deckCards.length === 0 ? (
        <EmptyState
          icon={<Brain size={22} />}
          title={query ? "No matching cards" : "This deck is empty"}
          action={!query && <Button variant="primary" onClick={() => setEditing("new")}><Plus size={16} /> Add a card</Button>}
        >
          {!query && "Add cards here, or create them from a note with “Make flashcards”."}
        </EmptyState>
      ) : (
        <ul className="mt-4 divide-y divide-border rounded-xl border border-border bg-surface">
          {deckCards.map((c) => (
            <li key={c.id} className="flex items-start gap-3 px-4 py-3">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing(c)}>
                <p className="truncate text-sm font-medium">{stripMarkdown(c.front)}</p>
                <p className="truncate text-sm text-muted">{stripMarkdown(c.back)}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge>{dueLabel(c)}</Badge>
                  {c.state === "review" && <Badge>{c.interval}d interval</Badge>}
                  {c.noteId && (
                    <Link
                      href={`/app/notes?id=${c.noteId}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 text-xs text-muted hover:text-accent"
                    >
                      <FileText size={12} /> From note
                    </Link>
                  )}
                </div>
              </button>
              <IconButton
                label={c.suspended ? "Resume card" : "Suspend card"}
                onClick={() => void update(db, "cards", c.id, { suspended: !c.suspended })}
              >
                {c.suspended ? <Play size={15} /> : <Pause size={15} />}
              </IconButton>
            </li>
          ))}
        </ul>
      )}

      <CardDialog
        card={editing}
        onClose={() => {
          setEditing(null);
          if (cardParam) router.replace(`/app/study/deck?id=${deck.id}`);
        }}
        onSave={async (cards, again) => {
          if (editing === "new") {
            await createCards(db, deck.id, cards);
            notify(cards.length === 1 ? "Card added." : `${cards.length} cards added.`);
            if (!again) setEditing(null);
          } else if (editing) {
            const [{ front, back }] = cards;
            await update(db, "cards", editing.id, { front, back });
            setEditing(null);
          }
        }}
        onReset={async (c) => {
          await resetCard(db, c);
          notify("Card reset to new.");
          setEditing(null);
        }}
        onDelete={async (c) => {
          await remove(db, "cards", [c.id]);
          notify("Card deleted.");
          setEditing(null);
        }}
      />

      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Edit deck">
        {settingsOpen && (
          <DeckSettings
            deck={deck}
            defaults={settings.limits}
            onSave={async (name, description, options) => {
              await update(db, "decks", deck.id, { name: name.trim() || deck.name, description, ...options });
              setSettingsOpen(false);
            }}
            onDelete={async () => {
              await deleteDeck(db, deck.id);
              notify("Deck deleted.");
              router.replace("/app/study");
            }}
          />
        )}
      </Modal>
    </div>
  );
}

/** Text field value for an optional daily limit: blank means "use the default". */
function limitText(value: number | null | undefined): string {
  return value == null ? "" : String(value);
}

function parseLimit(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n <= 9999 ? n : undefined;
}

function DeckSettings({
  deck,
  defaults,
  onSave,
  onDelete,
}: {
  deck: Deck;
  defaults: StudyLimits;
  onSave: (name: string, description: string, options: Required<DeckOptions>) => void;
  onDelete: () => void;
}) {
  const [n, setN] = useState(deck.name);
  const [d, setD] = useState(deck.description);
  const [newPerDay, setNewPerDay] = useState(limitText(deck.newPerDay));
  const [reviewsPerDay, setReviewsPerDay] = useState(limitText(deck.reviewsPerDay));
  const [learning, setLearning] = useState(deck.learningSteps?.length ? formatSteps(deck.learningSteps) : "");
  const [relearning, setRelearning] = useState(deck.relearningSteps?.length ? formatSteps(deck.relearningSteps) : "");
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  function submit() {
    const newLimit = parseLimit(newPerDay);
    const reviewLimit = parseLimit(reviewsPerDay);
    if (newLimit === undefined || reviewLimit === undefined) {
      setError("Daily limits must be whole numbers from 0 to 9999.");
      return;
    }
    const learningSteps = parseSteps(learning);
    const relearningSteps = parseSteps(relearning);
    if (!learningSteps || !relearningSteps) {
      setError(`Write steps like "1m 10m 1h 1d": up to ${MAX_STEPS} steps, each from 1 minute to 30 days.`);
      return;
    }
    setError(null);
    onSave(n, d, {
      newPerDay: newLimit,
      reviewsPerDay: reviewLimit,
      learningSteps: learningSteps.length ? learningSteps : null,
      relearningSteps: relearningSteps.length ? relearningSteps : null,
    });
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input value={n} onChange={(e) => setN(e.target.value)} aria-label="Deck name" maxLength={200} />
      <Textarea value={d} onChange={(e) => setD(e.target.value)} aria-label="Description" rows={3} placeholder="Description" />
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Study options</legend>
        <p className="text-xs text-muted">Leave a field blank to use the default.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1.5 block">New cards per day</span>
            <Input
              inputMode="numeric"
              value={newPerDay}
              onChange={(e) => setNewPerDay(e.target.value)}
              placeholder={`${defaults.newPerDay} (default)`}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block">Reviews per day</span>
            <Input
              inputMode="numeric"
              value={reviewsPerDay}
              onChange={(e) => setReviewsPerDay(e.target.value)}
              placeholder={`${defaults.reviewsPerDay} (default)`}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block">Learning steps</span>
            <Input
              value={learning}
              onChange={(e) => setLearning(e.target.value)}
              placeholder={`${formatSteps(DEFAULT_CONFIG.learningSteps)} (default)`}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block">Relearning steps</span>
            <Input
              value={relearning}
              onChange={(e) => setRelearning(e.target.value)}
              placeholder={`${formatSteps(DEFAULT_CONFIG.relearningSteps)} (default)`}
            />
          </label>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </fieldset>
      <div className="flex justify-between">
        {confirm ? (
          <Button variant="danger" size="sm" onClick={onDelete}>
            Delete deck and its cards
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setConfirm(true)}>
            <Trash2 size={14} /> Delete deck
          </Button>
        )}
        <Button type="submit" variant="primary">
          Save
        </Button>
      </div>
    </form>
  );
}

function CardDialog({
  card,
  onClose,
  onSave,
  onReset,
  onDelete,
}: {
  card: CardRecord | "new" | null;
  onClose: () => void;
  onSave: (cards: ExtractedCard[], again: boolean) => Promise<void>;
  onReset: (c: CardRecord) => void;
  onDelete: (c: CardRecord) => void;
}) {
  return (
    <Modal open={card !== null} onClose={onClose} title={card === "new" ? "New card" : "Edit card"} wide>
      {card !== null && <CardForm key={card === "new" ? "new" : card.id} card={card} onSave={onSave} onReset={onReset} onDelete={onDelete} />}
    </Modal>
  );
}

function CardForm({
  card,
  onSave,
  onReset,
  onDelete,
}: {
  card: CardRecord | "new";
  onSave: (cards: ExtractedCard[], again: boolean) => Promise<void>;
  onReset: (c: CardRecord) => void;
  onDelete: (c: CardRecord) => void;
}) {
  const existing = card === "new" ? null : card;
  const [kind, setKind] = useState<"basic" | "cloze">("basic");
  const [front, setFront] = useState(existing?.front ?? "");
  const [back, setBack] = useState(existing?.back ?? "");
  const [clozeText, setClozeText] = useState("");
  const [preview, setPreview] = useState(false);
  const clozeCards = useMemo(() => (kind === "cloze" ? expandCloze(clozeText) : []), [kind, clozeText]);
  const cards: ExtractedCard[] = kind === "cloze" ? clozeCards : [{ front, back }];
  const valid = kind === "cloze" ? clozeCards.length > 0 : Boolean(front.trim() && back.trim());
  const addLabel = kind === "cloze" && clozeCards.length > 1 ? `Add ${clozeCards.length} cards` : "Add card";

  async function submit(again: boolean) {
    if (!valid) return;
    await onSave(cards, again);
    if (again) {
      setFront("");
      setBack("");
      setClozeText("");
    }
  }

  const submitOnCtrlEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit(card === "new");
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        {card === "new" ? (
          <div className="inline-flex rounded-lg border border-border p-0.5 text-xs" role="group" aria-label="Card type">
            {([
              ["basic", "Basic"],
              ["cloze", "Cloze"],
            ] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn("rounded-md px-2.5 py-1", kind === k ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <button type="button" className="text-xs text-accent hover:underline" onClick={() => setPreview((p) => !p)}>
          {preview ? "Edit" : "Preview"}
        </button>
      </div>
      {kind === "cloze" ? (
        preview ? (
          clozeCards.length ? (
            <ol className="space-y-3" aria-label="Cards that will be added">
              {clozeCards.map((c, i) => (
                <li key={i}>
                  <Card className="space-y-3 p-4">
                    <Markdown source={c.front} />
                    <hr className="border-border" />
                    <Markdown source={c.back} />
                  </Card>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted">No cloze deletions yet.</p>
          )
        ) : (
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Text</span>
            <Textarea
              autoFocus
              value={clozeText}
              onChange={(e) => setClozeText(e.target.value)}
              rows={4}
              placeholder="The {{c1::mitochondria}} is the {{c2::powerhouse}} of the cell."
              aria-describedby="cloze-help"
              onKeyDown={submitOnCtrlEnter}
            />
            <span id="cloze-help" className="mt-1.5 block text-xs text-muted">
              Wrap text in {"{{c1::…}}"} to hide it. Each number becomes its own card; add a hint with {"{{c1::answer::hint}}"}.
              {clozeCards.length > 0 && ` ${clozeCards.length} card${clozeCards.length === 1 ? "" : "s"} will be added.`}
            </span>
          </label>
        )
      ) : preview ? (
        <Card className="space-y-4 p-5">
          <Markdown source={front || "_Front_"} />
          <hr className="border-border" />
          <Markdown source={back || "_Back_"} />
        </Card>
      ) : (
        <>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Front</span>
            <Textarea autoFocus value={front} onChange={(e) => setFront(e.target.value)} rows={3} placeholder="Question or prompt (Markdown works)" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Back</span>
            <Textarea
              value={back}
              onChange={(e) => setBack(e.target.value)}
              rows={4}
              placeholder="Answer"
              onKeyDown={submitOnCtrlEnter}
            />
          </label>
        </>
      )}
      {existing && (
        <p className="text-xs text-muted">
          {existing.reps} review{existing.reps === 1 ? "" : "s"} · {existing.lapses} lapse{existing.lapses === 1 ? "" : "s"} · ease{" "}
          {existing.ease.toFixed(2)}
        </p>
      )}
      <div className="flex flex-wrap justify-between gap-2">
        {existing ? (
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" onClick={() => onReset(existing)}>
              <RotateCcw size={14} /> Reset progress
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onDelete(existing)}>
              <Trash2 size={14} /> Delete
            </Button>
          </div>
        ) : (
          <span className="self-center text-xs text-muted">Ctrl+Enter adds and starts another</span>
        )}
        <div className="flex gap-2">
          {card === "new" && (
            <Button disabled={!valid} onClick={() => void submit(true)}>
              Add another
            </Button>
          )}
          <Button type="submit" variant="primary" disabled={!valid}>
            {card === "new" ? addLabel : "Save"}
          </Button>
        </div>
      </div>
    </form>
  );
}
