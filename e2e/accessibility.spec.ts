import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, noteInList, restoreStudyHistory, test, writeNote } from "./helpers";

/**
 * Automated accessibility checks of every screen and dialog, in the light and
 * the dark theme, against the WCAG 2.2 A and AA rules axe knows. They catch
 * missing names, poor contrast and the like; what can be done with the
 * keyboard, and where focus goes, is covered by keyboard.spec.ts.
 */
const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa", "best-practice"];

test.use({ contextOptions: { reducedMotion: "reduce" } });

// A test here scans up to a dozen screens twice each, which takes about half a
// minute on a CI machine. The usual limit of 30 seconds is for a single journey.
test.describe.configure({ timeout: 120_000 });

/** Checks the page as it is now in both themes. Reports every problem found, not only the first screen's. */
async function check(page: Page, screen: string, part = "html") {
  for (const theme of ["dark", "light"]) {
    await page.evaluate(async (dark) => {
      document.documentElement.classList.toggle("dark", dark);
      // Colours change through (very short) transitions; measure the final ones.
      const frame = () => new Promise(requestAnimationFrame);
      do await frame();
      while (document.getAnimations().some((a) => a.playState === "running"));
      await frame();
    }, theme === "dark");
    const { violations } = await new AxeBuilder({ page }).include(part).withTags(RULES).analyze();
    const found = violations.flatMap((v) =>
      v.nodes.map((n) => `${v.id}: ${n.target.join(" ")}\n  ${n.failureSummary?.replace(/\s*\n\s*/g, " ")}`),
    );
    expect.soft(found, `${screen}, ${theme}`).toEqual([]);
  }
}

const open = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();

test("signed-out pages", async ({ page }) => {
  for (const path of ["/", "/login", "/register", "/forgot-password", "/reset-password", "/reset-password?token=used"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await check(page, path);
  }
});

test("a new account's empty screens", async ({ page, account }) => {
  await check(page, `home of ${account.name}`);
  for (const [link, content] of [
    ["Notes", "No notes here yet"],
    ["Study", "No decks yet"],
    ["Saved", "No saved links yet"],
    ["Search", "Search everything"],
  ]) {
    await open(page, link);
    await expect(page.getByRole("heading", { name: content })).toBeVisible();
    await check(page, `empty ${link}`);
  }
});

test("notes", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await open(page, "Notes");
  await page.getByRole("button", { name: "New notebook" }).click();
  await check(page, "notebook dialog");
  await page.getByRole("dialog").getByLabel("Name").fill("Biology");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await writeNote(
    page,
    "Cells",
    "# Cells\n\nSee [[Plants]] and [a site](https://example.com).\n\n- [ ] Read chapter 2\n- [x] Draw a cell\n\n> Quoted\n\n`code`\n\n```\nlet x = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nPowerhouse :: Mitochondria\n\nAn older part that gets cut, and so ends up in the version history of this note.",
  );
  await page.getByRole("textbox", { name: "Add tag" }).fill("exam");
  // Only the list: it covers part of the toolbar until it closes.
  await check(page, "tag suggestions", "[aria-label='Tag suggestions']");
  await page.getByRole("textbox", { name: "Add tag" }).press("Enter");
  await expect(page.getByRole("button", { name: "Remove tag exam" })).toBeVisible();
  await check(page, "writing a note");

  await page.getByRole("button", { name: "Split" }).click();
  await check(page, "split view");
  await page.getByRole("button", { name: "Preview" }).click();
  await check(page, "preview");
  await page.getByRole("button", { name: "Write" }).click();

  await page.getByRole("textbox", { name: "Note content" }).fill("Powerhouse :: Mitochondria");
  await expect(noteInList(page, "Cells")).toContainText("Powerhouse");
  await page.getByRole("button", { name: "Version history" }).click();
  await expect(page.getByRole("dialog").getByRole("deletion").first()).toBeVisible();
  await check(page, "version history");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Make flashcards" }).click();
  await check(page, "make flashcards");
  await page.getByRole("dialog").getByRole("button", { name: "Add 1 card" }).click();
  await expect(page.getByRole("link", { name: "Study 1 card" })).toBeVisible();
  await check(page, "a note with cards to study");

  await page.getByRole("button", { name: "Select notes" }).click();
  await noteInList(page, "Cells").getByRole("checkbox").click();
  await check(page, "selecting notes");
  await page.getByRole("button", { name: "Select notes" }).click();

  await page.getByRole("button", { name: "Move to trash" }).click();
  await expect(page.getByText("Moved to trash.")).toBeVisible();
  await check(page, "a message with Undo");
  await page.getByRole("button", { name: "Trash", exact: true }).click();
  await noteInList(page, "Cells").getByRole("button").click();
  await check(page, "a note in the trash");
});

test("study", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await open(page, "Study");
  await page.getByRole("button", { name: "New deck" }).click();
  await check(page, "new deck dialog");
  await page.getByLabel("Deck name").fill("Capitals");
  await page.getByRole("button", { name: "Create deck" }).click();
  await page.getByRole("link", { name: "Capitals", exact: true }).click();
  await expect(page.getByRole("heading", { name: "This deck is empty" })).toBeVisible();
  await check(page, "empty deck");
  await page.getByRole("button", { name: "Add card" }).click();
  await page.getByLabel("Front").fill("Capital of Kenya");
  await page.getByLabel("Back").fill("Nairobi");
  await check(page, "card dialog");
  await page.getByRole("dialog").getByRole("button", { name: "Add card" }).click();
  await expect(page.getByRole("button", { name: "Suspend card: Capital of Kenya" })).toBeVisible();
  await check(page, "deck");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("New cards per day").fill("many");
  await page.getByRole("button", { name: "Save" }).click();
  await check(page, "deck options with an error");
  await page.getByRole("button", { name: "Delete deck" }).click();
  await check(page, "deleting a deck");
  await page.keyboard.press("Escape");

  await page.getByRole("main").getByRole("link", { name: "Study", exact: true }).last().click();
  await expect(page.getByRole("button", { name: /^Show answer/ })).toBeVisible();
  await check(page, "question");
  await page.getByRole("button", { name: /^Show answer/ }).click();
  await check(page, "answer");
  await page.getByRole("button", { name: /^Easy/ }).click();
  await expect(page.getByRole("heading", { name: "Session complete" })).toBeVisible();
  await check(page, "session complete");
  await page.getByRole("link", { name: "Back to decks" }).click();
  await expect(page.getByRole("heading", { name: "Reviews, last 30 days" })).toBeVisible();
  await check(page, "study");
  await open(page, "Home");
  await expect(page.getByRole("heading", { name: "Last 14 days" })).toBeVisible();
  await check(page, "home with activity");
});

test("study charts", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await restoreStudyHistory(page);
  await open(page, "Study");
  await expect(page.getByRole("heading", { name: "Retention by deck, last 30 days" })).toBeVisible();
  await page.getByRole("group", { name: /^Reviews per day/ }).focus();
  await check(page, "study with a history");
  await page.getByRole("link", { name: "Verbs", exact: true }).last().click();
  await expect(page.getByRole("heading", { name: "Retention, last 12 weeks" })).toBeVisible();
  await check(page, "deck with a history");
});

test("saved links, search, settings and the command palette", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await open(page, "Saved");
  await page.getByRole("button", { name: "Save a link" }).click();
  await page.getByLabel("Link", { exact: true }).fill("https://example.com/plants");
  await page.getByLabel("Title").fill("How plants grow");
  await page.getByLabel("Tags").fill("biology");
  await check(page, "link dialog");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "How plants grow", exact: true })).toBeVisible();
  await check(page, "saved links");

  await open(page, "Search");
  await page.getByRole("searchbox", { name: "Search" }).fill("plants");
  await expect(page.getByRole("main").getByRole("status").filter({ hasText: /^1 result$/ })).toBeAttached();
  await check(page, "search results");

  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search and commands" }).fill("plants");
  await check(page, "command palette");
  await page.keyboard.press("Escape");

  await page.goto("/app/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await check(page, "settings");
  await page.keyboard.press("?");
  await check(page, "keyboard shortcuts");
});

test("the phone layout", async ({ page, account }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await check(page, `home of ${account.name}`);
  await open(page, "Notes");
  await page.getByRole("button", { name: "New note" }).first().click();
  await page.getByRole("textbox", { name: "Title" }).fill("Cells");
  await page.getByRole("textbox", { name: "Note content" }).fill("Mitochondria");
  await check(page, "note on a phone");
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect(noteInList(page, "Cells").getByRole("button")).toBeFocused();
  await check(page, "note list on a phone");
  await page.getByRole("button", { name: "Notebooks and tags" }).click();
  await check(page, "notebooks and tags on a phone");
});
