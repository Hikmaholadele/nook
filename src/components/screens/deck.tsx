"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, Brain, FileText, Pause, Pencil, Play, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { Markdown } from "@/components/markdown";
import { RetentionHistory } from "@/components/study/deck-retention";
import { useStudyData } from "@/components/study/use-study-data";
import { SwipeToDelete } from "@/components/swipe-to-delete";
import { useListFocus } from "@/components/use-list-focus";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, EmptyState, Input, Modal, Spinner, Textarea, cn } from "@/components/ui";
import { useNow } from "@/components/use-now";
import { useMacKeys } from "@/components/shortcut-sheet";
import { matchesShortcut, shortcutLabel } from "@/lib/shortcuts";
import { createCards, deleteDeck, resetCard } from "@/lib/actions";
import { expandCloze } from "@/lib/cards/cloze";
import type { ExtractedCard } from "@/lib/cards/extract";
import { remove, update } from "@/lib/local/repo";
import type { Card as CardRecord, Deck, DeckOptions } from "@/lib/model";
import {
  type DeckOptionsErrors,
  type DeckOptionsInput,
  formatSteps,
  limitText,
  parseDeckOptions,
  stepsText,
} from "@/lib/srs/deck-options";
import { startOfTomorrow, type StudyLimits } from "@/lib/srs/queue";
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
  const { decks, cards, logs, deckOf, loaded } = useStudyData();
  const now = useNow();
  const cardParam = params.get("card");
  const deckId = params.get("id") ?? cards.find((c) => c.id === cardParam)?.deckId ?? null;
  const deck = decks.find((d) => d.id === deckId);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<CardRecord | "new" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { list, listProps } = useListFocus(heading);
  const [handledCard, setHandledCard] = useState<string | null>(null);

  const deckCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards
      .filter((c) => c.deckId === deckId)
      .filter((c) => !q || `${c.front}\n${c.back}`.toLowerCase().includes(q))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [cards, deckId, query]);

  // ?card= opens a card. This screen outlives a visit, so each new link counts,
  // and so does the same one again once the URL has moved on.
  if (cardParam !== handledCard && loaded) {
    const target = cards.find((c) => c.id === cardParam);
    if (target || !cardParam) setHandledCard(cardParam);
    if (target) setEditing(target);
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

  function closeCard() {
    setEditing(null);
    if (cardParam && deckId) router.replace(`/app/study/deck?id=${deckId}`);
  }

  async function deleteCard(c: CardRecord) {
    await remove(db, "cards", [c.id]);
    notify("Card deleted.", { action: { label: "Undo", run: () => void update(db, "cards", c.id, { deletedAt: null }) } });
  }

  function dueLabel(c: CardRecord) {
    if (c.suspended) return "Suspended";
    if (c.state === "new" && c.due < startOfTomorrow(now)) return "New"; // later: skipped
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
          <h1 ref={heading} tabIndex={-1} className="truncate font-serif text-3xl tracking-tight outline-none">{deck.name}</h1>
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

      <RetentionHistory deckId={deck.id} deckOf={deckOf} logs={logs} now={now} />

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
        <ul ref={list} {...listProps} className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {deckCards.map((c) => (
            <li key={c.id}>
              <SwipeToDelete
                label={`Delete card: ${stripMarkdown(c.front)}`}
                onDelete={() => void deleteCard(c)}
                className="flex items-start gap-3 bg-surface px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <button type="button" className="block w-full text-left" onClick={() => setEditing(c)}>
                    <p className="truncate text-sm font-medium">{stripMarkdown(c.front)}</p>
                    <p className="truncate text-sm text-muted">{stripMarkdown(c.back)}</p>
                  </button>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Badge>{dueLabel(c)}</Badge>
                    {c.state === "review" && <Badge>{c.interval}d interval</Badge>}
                    {c.noteId && (
                      <Link
                        href={`/app/notes?id=${c.noteId}`}
                        className="inline-flex items-center gap-1 text-xs text-muted hover:text-accent"
                      >
                        <FileText size={12} /> From note
                      </Link>
                    )}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${c.suspended ? "Resume" : "Suspend"} card: ${stripMarkdown(c.front)}`}
                  onClick={() => void update(db, "cards", c.id, { suspended: !c.suspended })}
                >
                  {c.suspended ? <Play size={15} /> : <Pause size={15} />}
                  {c.suspended ? "Resume" : "Suspend"}
                </Button>
              </SwipeToDelete>
            </li>
          ))}
        </ul>
      )}

      <CardDialog
        card={editing}
        onClose={closeCard}
        onSave={async (cards, again) => {
          if (editing === "new") {
            await createCards(db, deck.id, cards);
            notify(cards.length === 1 ? "Card added." : `${cards.length} cards added.`);
            if (!again) closeCard();
          } else if (editing) {
            const [{ front, back }] = cards;
            await update(db, "cards", editing.id, { front, back });
            closeCard();
          }
        }}
        onReset={async (c) => {
          await resetCard(db, c);
          notify("Card reset to new.");
          closeCard();
        }}
        onDelete={async (c) => {
          await deleteCard(c);
          closeCard();
        }}
      />

      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Edit deck">
        {settingsOpen && (
          <DeckSettings
            deck={deck}
            defaults={settings.limits}
            onSave={async (name, description, options) => {
              await update(db, "decks", deck.id, { name: name.trim() || deck.name, description, ...options, deletedAt: null });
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

type OptionField = keyof DeckOptionsInput;

const OPTION_FIELDS: { field: OptionField; label: string; numeric?: boolean }[] = [
  { field: "newPerDay", label: "New cards per day", numeric: true },
  { field: "reviewsPerDay", label: "Reviews per day", numeric: true },
  { field: "learningSteps", label: "Learning steps" },
  { field: "relearningSteps", label: "Relearning steps" },
];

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
  const idPrefix = useId();
  const [n, setN] = useState(deck.name);
  const [d, setD] = useState(deck.description);
  const [options, setOptions] = useState<DeckOptionsInput>({
    newPerDay: limitText(deck.newPerDay),
    reviewsPerDay: limitText(deck.reviewsPerDay),
    learningSteps: stepsText(deck.learningSteps),
    relearningSteps: stepsText(deck.relearningSteps),
  });
  const [errors, setErrors] = useState<DeckOptionsErrors>({});
  const [confirm, setConfirm] = useState(false);
  const fieldRefs = useRef<Partial<Record<OptionField, HTMLInputElement | null>>>({});

  // After a failed save, move focus to the first field that needs fixing. This
  // runs once the error text is rendered, so screen readers announce it.
  useEffect(() => {
    const first = OPTION_FIELDS.find(({ field }) => errors[field]);
    if (first) fieldRefs.current[first.field]?.focus();
  }, [errors]);

  const placeholders: Record<OptionField, string> = {
    newPerDay: `${defaults.newPerDay} (default)`,
    reviewsPerDay: `${defaults.reviewsPerDay} (default)`,
    learningSteps: `${formatSteps(DEFAULT_CONFIG.learningSteps)} (default)`,
    relearningSteps: `${formatSteps(DEFAULT_CONFIG.relearningSteps)} (default)`,
  };
  const hintId = `${idPrefix}-hint`;
  const errorId = (field: OptionField) => `${idPrefix}-${field}-error`;

  function submit() {
    const result = parseDeckOptions(options);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    onSave(n, d, result.options);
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
        <p id={hintId} className="text-xs text-muted">
          Leave a field blank to use the default.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {OPTION_FIELDS.map(({ field, label, numeric }) => {
            const error = errors[field];
            return (
              <div key={field} className="text-sm">
                <label className="block">
                  <span className="mb-1.5 block">{label}</span>
                  <Input
                    ref={(el) => {
                      fieldRefs.current[field] = el;
                    }}
                    inputMode={numeric ? "numeric" : undefined}
                    value={options[field]}
                    onChange={(e) => setOptions((o) => ({ ...o, [field]: e.target.value }))}
                    placeholder={placeholders[field]}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${errorId(field)} ${hintId}` : hintId}
                    className="aria-invalid:border-danger"
                  />
                </label>
                {error && (
                  <p id={errorId(field)} className="mt-1 text-xs text-danger">
                    {error}
                  </p>
                )}
              </div>
            );
          })}
        </div>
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
  const [added, setAdded] = useState(0);
  const firstField = useRef<HTMLTextAreaElement>(null);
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
      setAdded((n) => n + cards.length);
      // "Add another" is disabled now that the fields are empty, so focus cannot stay there.
      firstField.current?.focus();
    }
  }

  const mac = useMacKeys();
  const submitOnCtrlEnter = (e: KeyboardEvent) => {
    if (matchesShortcut("forms.submit", e)) {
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
              ref={firstField}
              data-autofocus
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
            <Textarea
              ref={firstField}
              data-autofocus
              value={front}
              onChange={(e) => setFront(e.target.value)}
              rows={3}
              placeholder="Question or prompt (Markdown works)"
            />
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
          <span className="self-center text-xs text-muted">
            {shortcutLabel("forms.submit", mac)} adds and starts another
            {/* The message at the bottom of the page is out of reach for screen readers while a dialog is open. */}
            <span role="status" className="sr-only">
              {added > 0 && `${added} card${added === 1 ? "" : "s"} added`}
            </span>
          </span>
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
