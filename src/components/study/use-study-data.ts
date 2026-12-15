"use client";

import { useLiveQuery } from "dexie-react-hooks";
import type { Card, Deck, ReviewLog } from "@/lib/model";
import { useDb } from "../app-provider";

export interface StudyData {
  decks: Deck[];
  cards: Card[];
  logs: ReviewLog[];
  loaded: boolean;
}

export function useStudyData(): StudyData {
  const db = useDb();
  const raw = useLiveQuery(async () => {
    const [decks, cards, logs] = await Promise.all([
      db.decks.filter((d) => d.deletedAt === null).toArray(),
      db.cards.filter((c) => c.deletedAt === null).toArray(),
      db.reviewLogs.filter((l) => l.deletedAt === null).toArray(),
    ]);
    decks.sort((a, b) => a.name.localeCompare(b.name));
    return { decks, cards, logs };
  }, [db]);
  return { decks: raw?.decks ?? [], cards: raw?.cards ?? [], logs: raw?.logs ?? [], loaded: raw !== undefined };
}
