import type { SyncFields } from "../model";

/**
 * Last-write-wins conflict resolution, shared by client and server.
 *
 * The incoming record wins when it was updated later. Ties are broken by a
 * deterministic comparison of the serialised records so every replica that
 * sees the same two versions picks the same winner, whatever the order of
 * arrival. Deletes are just updates with `deletedAt` set, so they follow the
 * same rule; an edit made after a delete revives the record.
 */
export function incomingWins<T extends SyncFields>(existing: T | undefined, incoming: T): boolean {
  if (!existing) return true;
  if (incoming.updatedAt !== existing.updatedAt) return incoming.updatedAt > existing.updatedAt;
  return stableStringify(incoming) > stableStringify(existing);
}

/** Merges `incoming` into `existing`, returning the winners that changed. */
export function mergeRecords<T extends SyncFields>(
  existing: Map<string, T>,
  incoming: T[],
): T[] {
  const changed: T[] = [];
  for (const record of incoming) {
    const current = existing.get(record.id);
    if (incomingWins(current, record) && stableStringify(current) !== stableStringify(record)) {
      existing.set(record.id, record);
      changed.push(record);
    }
  }
  return changed;
}

export function stableStringify(value: unknown): string {
  if (value === undefined) return "";
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}
