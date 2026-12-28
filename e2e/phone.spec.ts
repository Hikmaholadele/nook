import type { Locator, Page } from "@playwright/test";
import { expect, noteInList, test } from "./helpers";

/** What is different on a phone: swiping, and the Save button leading back to the list. */

test.use({ viewport: { width: 375, height: 720 }, hasTouch: true, isMobile: true });

test.beforeEach(({ account }) => {
  expect(account.email).toBeTruthy();
});

const open = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).tap();

/** Drags a finger across `target`. Real touches, so that the browser may also decide to scroll. */
async function swipe(page: Page, target: Locator, dx: number, dy = 0) {
  const box = (await target.boundingBox())!;
  const x = box.x + box.width * 0.8;
  const y = box.y + box.height / 2;
  const client = await page.context().newCDPSession(page);
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 10; i++) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }],
    });
    await page.waitForTimeout(16); // about a real finger's speed
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();
}

async function saveNote(page: Page, title: string, content = "") {
  await page.getByRole("region", { name: "Notes" }).getByRole("button", { name: "New note" }).first().tap();
  await page.getByRole("textbox", { name: "Title" }).fill(title);
  await page.getByRole("textbox", { name: "Note content" }).fill(content);
  await page.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByText("Note saved.").last()).toBeVisible();
  await expect(noteInList(page, title)).toBeVisible();
}

test("Save keeps the note and goes back to the list", async ({ page }) => {
  await open(page, "Notes");
  await saveNote(page, "Cells", "Mitochondria");
  await expect(page.getByRole("textbox", { name: "Title" })).toBeHidden();
  await page.reload();
  await expect(noteInList(page, "Cells")).toContainText("Mitochondria");
});

test("a note's actions are in a menu with names", async ({ page }) => {
  await open(page, "Notes");
  await saveNote(page, "Cells", "Powerhouse :: Mitochondria");
  await noteInList(page, "Cells").getByRole("button").tap();
  await page.getByRole("button", { name: "More actions" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "Make flashcards" }).tap();
  await expect(page.getByRole("dialog", { name: "Make flashcards from this note" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).tap();
  await page.getByRole("button", { name: "More actions" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "Move to trash" }).tap();
  await expect(noteInList(page, "Cells")).toHaveCount(0);
});

test("swiping a note uncovers Delete, and a long swipe deletes", async ({ page }) => {
  await open(page, "Notes");
  await saveNote(page, "Cells");
  await saveNote(page, "Plants");
  const cells = noteInList(page, "Cells");
  const remove = page.getByRole("button", { name: "Delete Cells" });

  await swipe(page, cells, 100); // the wrong way
  await swipe(page, cells, -20, 150); // scrolling
  await expect(remove).toHaveCount(0);

  await swipe(page, cells, -100);
  await expect(remove).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeHidden(); // a swipe is not a tap
  await noteInList(page, "Plants").getByRole("button").tap({ trial: true });
  await cells.getByRole("button", { name: /^Cells/ }).tap({ position: { x: 150, y: 20 } }); // closes it again
  await expect(remove).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Title" })).toBeHidden();

  await swipe(page, cells, -100);
  await remove.tap();
  await expect(cells).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(cells).toBeVisible();

  await swipe(page, cells, -260);
  await expect(cells).toHaveCount(0);
  await expect(noteInList(page, "Plants")).toBeVisible();
});

test("decks and cards can be deleted by swiping", async ({ page }) => {
  await open(page, "Study");
  for (const name of ["Capitals", "Verbs"]) {
    await page.getByRole("button", { name: "New deck" }).tap();
    await page.getByLabel("Deck name").fill(name);
    await page.getByRole("button", { name: "Create deck" }).tap();
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  }
  const deck = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });

  await page.getByRole("link", { name: "Cards in Capitals" }).tap();
  await page.getByRole("button", { name: "Add card" }).tap();
  await page.getByLabel("Front").fill("Capital of Kenya");
  await page.getByLabel("Back").fill("Nairobi");
  await page.getByRole("dialog").getByRole("button", { name: "Add card" }).tap();
  const card = page.getByRole("listitem").filter({ hasText: "Capital of Kenya" });
  await expect(card).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await swipe(page, card, -260);
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(card).toBeVisible();

  await open(page, "Study");
  const remove = page.getByRole("button", { name: "Delete Capitals" });
  await expect(remove).toHaveCount(0); // the button on the deck is for a mouse
  await swipe(page, deck("Capitals"), -100);
  await expect(remove).toHaveCount(1);
  await remove.tap();
  const dialog = page.getByRole("dialog", { name: "Delete deck?" });
  await expect(dialog).toContainText("“Capitals” and its 1 card will be deleted");
  await dialog.getByRole("button", { name: "Cancel" }).tap();
  await expect(deck("Capitals")).toBeVisible();

  await swipe(page, deck("Capitals"), -260);
  await dialog.getByRole("button", { name: "Delete deck" }).tap();
  await expect(deck("Capitals")).toHaveCount(0);
  await expect(deck("Verbs")).toBeVisible();
  await page.reload();
  await expect(deck("Verbs")).toBeVisible();
  await expect(deck("Capitals")).toHaveCount(0);
});

test("nothing is wider than the screen", async ({ page }) => {
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  await open(page, "Notes");
  await saveNote(page, "Cells");
  expect(await width()).toBe(375);
  await page.getByRole("button", { name: "Select notes" }).tap();
  expect(await width()).toBe(375);
  await page.getByRole("button", { name: "Select notes" }).tap();
  await noteInList(page, "Cells").getByRole("button").tap();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeInViewport({ ratio: 1 });
  expect(await width()).toBe(375);
});
