/**
 * Line-based three-way merge for note text: given the text two devices
 * started from and what each made of it, produces one text with both sets of
 * changes, or null when they changed the same lines differently.
 */

/** Lines [aStart, aEnd) of the old text became lines [bStart, bEnd) of the new one. */
export interface Hunk {
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
}

/**
 * Most line edits to trace exactly. The cost grows with the square of this,
 * so past it (a rewritten note) the whole changed part counts as one change.
 */
const MAX_EDITS = 1_000;

/** The changed line ranges between two texts, in order (Myers' algorithm). */
export function diffLines(a: string[], b: string[]): Hunk[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  if (n === 0 && m === 0) return [];
  const whole = [{ aStart: start, aEnd: endA, bStart: start, bEnd: endB }];
  if (n === 0 || m === 0) return whole;

  const max = Math.min(n + m, MAX_EDITS);
  const mid = max + 1;
  /** Furthest line of `a` reached on each diagonal; `trace` keeps a copy per step. */
  const reach = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let edits = -1;
  for (let d = 0; d <= max && edits < 0; d++) {
    trace.push(reach.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && reach[mid + k - 1] < reach[mid + k + 1]);
      let x = down ? reach[mid + k + 1] : reach[mid + k - 1] + 1;
      while (x < n && x - k < m && a[start + x] === b[start + x - k]) x++;
      reach[mid + k] = x;
      if (x >= n && x - k >= m) {
        edits = d;
        break;
      }
    }
  }
  if (edits < 0) return whole;

  // Walk back from the end, collecting single-line edits last to first.
  const hunks: Hunk[] = [];
  let x = n;
  let y = m;
  for (let d = edits; d > 0; d--) {
    const before = trace[d];
    const at = (k: number) => before[k + d + 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const fromK = down ? k + 1 : k - 1;
    const fromX = at(fromK);
    const fromY = fromX - fromK;
    const aStart = start + fromX;
    const bStart = start + fromY;
    const aEnd = aStart + (down ? 0 : 1);
    const bEnd = bStart + (down ? 1 : 0);
    const next = hunks.at(-1);
    if (next && next.aStart === aEnd && next.bStart === bEnd) {
      next.aStart = aStart;
      next.bStart = bStart;
    } else {
      hunks.push({ aStart, aEnd, bStart, bEnd });
    }
    x = fromX;
    y = fromY;
  }
  return hunks.reverse();
}

const isBlank = (lines: string[]) => lines.every((l) => l.trim() === "");
const sameLines = (a: string[], b: string[]) => a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * Merges two edits of `base`. Changes to different lines are both kept, also
 * when the lines are neighbours (two items ticked in one checklist). When
 * both added lines at the same place, `first`'s come before `second`'s.
 * Returns null when both changed the same lines in different ways.
 */
export function mergeText(base: string, first: string, second: string): string | null {
  if (first === second || second === base) return first;
  if (first === base) return second;

  const lines = base.split("\n");
  const sides = [first, second].map((text) => {
    const own = text.split("\n");
    return { lines: own, hunks: diffLines(lines, own), next: 0 };
  });
  const out: string[] = [];
  let pos = 0;

  for (;;) {
    const upcoming = sides.flatMap((s) => s.hunks[s.next] ?? []);
    if (upcoming.length === 0) break;
    // The earliest change, plus everything on either side that overlaps it.
    const lead = upcoming.reduce((a, b) => (b.aStart < a.aStart || (b.aStart === a.aStart && b.aEnd < a.aEnd) ? b : a));
    const from = lead.aStart;
    let to = lead.aEnd;
    const taken: Hunk[][] = [[], []];
    for (let grew = true; grew; ) {
      grew = false;
      sides.forEach((s, i) => {
        const h = s.hunks[s.next];
        if (!h) return;
        const samePlace = h.aStart === from && h.aEnd === from && to === from;
        if (h !== lead && !samePlace && !(h.aStart < to && h.aEnd > from)) return;
        taken[i].push(h);
        s.next++;
        to = Math.max(to, h.aEnd);
        grew = true;
      });
    }

    out.push(...lines.slice(pos, from));
    const [one, two] = sides.map((s, i) => {
      const own = taken[i];
      if (own.length === 0) return null;
      const last = own[own.length - 1];
      return s.lines.slice(own[0].bStart - (own[0].aStart - from), last.bEnd + (to - last.aEnd));
    });
    if (!one || !two) out.push(...(one ?? two ?? []));
    else if (sameLines(one, two)) out.push(...one);
    else if (isBlank(lines.slice(from, to))) {
      // Nothing was there before, so both are additions.
      out.push(...(isBlank(one) ? [] : one), ...(isBlank(two) ? [] : two));
    } else return null;
    pos = to;
  }
  out.push(...lines.slice(pos));
  return out.join("\n");
}

/**
 * Where a cursor at `offset` in `before` belongs once the text is `after`:
 * it keeps its place relative to the unchanged text around it.
 */
export function mapOffset(before: string, after: string, offset: number): number {
  const shorter = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shorter && before[prefix] === after[prefix]) prefix++;
  if (offset <= prefix) return offset;
  let suffix = 0;
  while (suffix < shorter - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  if (offset >= before.length - suffix) return after.length - (before.length - offset);
  return Math.min(offset, after.length - suffix);
}
