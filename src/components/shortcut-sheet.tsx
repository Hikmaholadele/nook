"use client";

import { Fragment, useSyncExternalStore } from "react";
import { comboKeys, isMacPlatform, shortcutGroups } from "@/lib/shortcuts";
import { Modal } from "./ui";

const noopSubscribe = () => () => {};

/** Whether to show macOS key names; false while rendering on the server. */
export function useMacKeys(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => isMacPlatform(navigator),
    () => false,
  );
}

/** The list of shortcuts, grouped by where they work. */
export function ShortcutList({ mac }: { mac: boolean }) {
  return (
    <div className="space-y-5">
      {shortcutGroups().map((group) => (
        <section key={group.scope} aria-labelledby={`shortcuts-${group.scope}`}>
          <h3 id={`shortcuts-${group.scope}`} className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
            {group.label}
          </h3>
          <dl className="divide-y divide-border rounded-lg border border-border">
            {group.items.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-4 px-3 py-2 text-sm">
                <dt>{item.description}</dt>
                <dd className="flex shrink-0 flex-wrap items-center justify-end gap-1 text-xs text-muted">
                  {item.combos.map((combo, i) => (
                    <Fragment key={i}>
                      {i > 0 && <span aria-hidden="true">/</span>}
                      <span className="inline-flex items-center gap-0.5">
                        {comboKeys(combo, mac).map((k) => (
                          <kbd
                            key={k}
                            className="min-w-6 rounded border border-border bg-surface-2 px-1.5 py-0.5 text-center font-sans text-[11px] font-medium text-fg"
                          >
                            {k}
                          </kbd>
                        ))}
                      </span>
                    </Fragment>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

/** Modal reference sheet of every keyboard shortcut. */
export function ShortcutSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const mac = useMacKeys();
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" wide>
      {/* Nothing in the list takes focus, so without this it could not be scrolled with the keyboard everywhere. */}
      <div role="group" aria-label="List of shortcuts" tabIndex={0} className="rounded-lg outline-offset-4">
        <ShortcutList mac={mac} />
      </div>
    </Modal>
  );
}
