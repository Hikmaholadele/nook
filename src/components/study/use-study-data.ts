"use client";

import { useLiveQuery } from "dexie-react-hooks";
import type { Card, Deck, ReviewLog } from "@/lib/model";
import { useDb } from "../app-provider";

export interface StudyData {
  decks: Deck[];
  cards: Card[];
  logs: ReviewLog[];
  /** Deck of every card, deleted ones included: their answers still count in a deck's history. */
  deckOf: Map<string, string>;
  loaded: boolean;
}

export function useStudyData(): StudyData {
  const db = useDb();
  const raw = useLiveQuery(async () => {
    const [decks, allCards, logs] = await Promise.all([
      db.decks.filter((d) => d.deletedAt === null).toArray(),
      db.cards.toArray(),
      db.reviewLogs.filter((l) => l.deletedAt === null).toArray(),
    ]);
    decks.sort((a, b) => a.name.localeCompare(b.name));
    return {
      decks,
      cards: allCards.filter((c) => c.deletedAt === null),
      logs,
      deckOf: new Map(allCards.map((c) => [c.id, c.deckId])),
    };
  }, [db]);
  return {
    decks: raw?.decks ?? [],
    cards: raw?.cards ?? [],
    logs: raw?.logs ?? [],
    deckOf: raw?.deckOf ?? new Map(),
    loaded: raw !== undefined,
  };
}
