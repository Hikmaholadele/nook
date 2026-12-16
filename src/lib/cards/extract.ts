/**
 * Finds flashcards written inside a note.
 *
 * Two formats are recognised:
 *
 *   What is the capital of Kenya? :: Nairobi
 *
 * and a multi-line form, for longer answers:
 *
 *   Q: Explain the CAP theorem
 *   A: A distributed store can guarantee at most two of
 *      consistency, availability and partition tolerance.
 *
 * A line with cloze deletions (`The {{c1::answer}} is here`) becomes one card
 * per cloze number; see `./cloze.ts`.
 *
 * Lines inside fenced code blocks are ignored.
 */

import { expandCloze, hasCloze } from "./cloze";

export interface ExtractedCard {
  front: string;
  back: string;
}

export function extractCards(markdown: string): ExtractedCard[] {
  const cards: ExtractedCard[] = [];
  const lines = markdown.split(/\r?\n/);
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    if (hasCloze(line)) {
      cards.push(...expandCloze(line.replace(/^\s*(?:[-*+]\s+)?/, "")));
      continue;
    }

    const inline = line.match(/^\s*(?:[-*+]\s+)?(.+?)\s+::\s+(.+?)\s*$/);
    if (inline) {
      cards.push({ front: inline[1].trim(), back: inline[2].trim() });
      continue;
    }

    const q = line.match(/^\s*Q:\s*(.+)$/i);
    if (q) {
      const front = [q[1].trim()];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !/^\s*A:/i.test(lines[j])) {
        front.push(lines[j].trim());
        j++;
      }
      const a = lines[j]?.match(/^\s*A:\s*(.*)$/i);
      if (!a) continue;
      const back = [a[1].trim()];
      j++;
      while (j < lines.length && lines[j].trim() && !/^\s*Q:/i.test(lines[j])) {
        back.push(lines[j].trim());
        j++;
      }
      cards.push({ front: front.join("\n"), back: back.filter(Boolean).join("\n") });
      i = j - 1;
    }
  }

  return cards.filter((c) => c.front && c.back);
}

/** Identity used to avoid creating the same card twice from one note. */
export function cardKey(card: { front: string }): string {
  return card.front.trim().toLowerCase().replace(/\s+/g, " ");
}
