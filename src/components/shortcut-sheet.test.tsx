import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SHORTCUTS, SCOPE_LABELS } from "@/lib/shortcuts";
import { ShortcutList } from "./shortcut-sheet";

describe("ShortcutList", () => {
  it("lists every shortcut under its section", () => {
    const html = renderToStaticMarkup(<ShortcutList mac={false} />);
    for (const label of Object.values(SCOPE_LABELS)) expect(html).toContain(label);
    for (const s of Object.values(SHORTCUTS)) expect(html).toContain(s.description);
    expect(html).toContain("<kbd");
    expect(html).toContain(">Ctrl<");
    expect(html).toContain(">Space<");
    expect(html).not.toContain("⌘");
  });

  it("uses macOS key names when asked", () => {
    const html = renderToStaticMarkup(<ShortcutList mac />);
    expect(html).toContain("⌘");
    expect(html).not.toContain(">Ctrl<");
  });
});
