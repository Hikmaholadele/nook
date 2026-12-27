"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useMemo } from "react";
import type { NookDB } from "@/lib/local/db";
import { useDb } from "../app-provider";

const KEY = "openNotebooks";

async function readOpen(db: NookDB): Promise<string[]> {
  const value = (await db.meta.get(KEY))?.value;
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

/** Changes which notebooks are open, dropping any that have been deleted since. */
export async function changeOpenNotebooks(db: NookDB, change: (open: Set<string>) => void): Promise<void> {
  await db.transaction("rw", [db.meta, db.notebooks], async () => {
    const open = new Set(await readOpen(db));
    change(open);
    const notebooks = await db.notebooks.bulkGet([...open]);
    await db.meta.put({ key: KEY, value: notebooks.flatMap((n) => (n && n.deletedAt === null ? [n.id] : [])) });
  });
}

/**
 * The notebooks whose sub-notebooks are shown. Kept in this device's database
 * for the account and not synced: a phone and a computer can differ.
 */
export function useOpenNotebooks() {
  const db = useDb();
  const ids = useLiveQuery(() => readOpen(db), [db]);
  /** Undefined until it has been read. */
  const open = useMemo(() => ids && new Set(ids), [ids]);

  const toggle = useCallback(
    (id: string) =>
      changeOpenNotebooks(db, (s) => {
        if (!s.delete(id)) s.add(id);
      }),
    [db],
  );
  const expand = useCallback((add: string[]) => changeOpenNotebooks(db, (s) => add.forEach((id) => s.add(id))), [db]);

  return { open, toggle, expand };
}
