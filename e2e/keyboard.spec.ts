import type { Locator, Page } from "@playwright/test";
import { expect, noteInList, test, writeNote } from "./helpers";

/** What can be done without a mouse, and where focus is afterwards. */

test.beforeEach(({ account }) => {
  expect(account.email).toBeTruthy();
});

const open = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();

/** Uses a control the way a keyboard does: focus, then Enter. */
async function press(control: Locator) {
  await control.focus();
  await control.press("Enter");
}

test("the first Tab stop skips the navigation", async ({ page }) => {
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Quick capture")).toBeFocused();
});

test("focus follows a review session", async ({ page }) => {
  await open(page, "Notes");
  await writeNote(page, "Capitals", "Capital of Kenya :: Nairobi\nCapital of Ghana :: Accra");
  await page.getByRole("button", { name: "Make flashcards" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add 2 cards" }).click();
  await expect(page.getByText("Added 2 flashcards.")).toBeVisible();
  await open(page, "Study");
  await page.getByRole("link", { name: "Study 2 cards" }).click();

  const question = page.getByRole("group", { name: "Question" });
  const answer = page.getByRole("group", { name: "Answer" });
  await expect(question).toHaveText("Capital of Kenya");
  await page.keyboard.press("Space");
  await expect(answer).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: /^Again/ })).toBeFocused();

  // Enter on a rating gives that rating. Anywhere else it means Good, which would leave this card in learning.
  await press(page.getByRole("button", { name: /^Easy/ }));
  await expect(question).toHaveText("Capital of Ghana");
  await expect(page.getByText("Left: 1 new, 0 learning, 0 due")).toBeAttached();
  await expect(question).toBeFocused();

  // Enter on a button presses it, though Enter elsewhere shows the answer.
  await press(page.getByRole("button", { name: "Undo" }));
  await expect(question).toHaveText("Capital of Kenya");
  await expect(question).toBeFocused();
  await expect(answer).toHaveCount(0);

  for (const text of ["Capital of Kenya", "Capital of Ghana"]) {
    await expect(question).toHaveText(text);
    await page.keyboard.press("Enter");
    await expect(answer).toBeFocused();
    await page.keyboard.press("4");
  }
  await expect(page.getByRole("heading", { name: "Session complete" })).toBeFocused();

  await press(page.getByRole("main").getByRole("link", { name: "Study", exact: true }));
  await expect(page).toHaveURL(/\/app\/study$/);
});

test("a key pressed the moment the next card appears counts", async ({ page }) => {
  await open(page, "Notes");
  await writeNote(page, "Capitals", "Capital of Kenya :: Nairobi\nCapital of Ghana :: Accra");
  await page.getByRole("button", { name: "Make flashcards" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add 2 cards" }).click();
  await expect(page.getByText("Added 2 flashcards.")).toBeVisible();
  await open(page, "Study");
  await page.getByRole("link", { name: "Study 2 cards" }).click();
  await expect(page.getByRole("group", { name: "Question" })).toHaveText("Capital of Kenya");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Answer" })).toHaveText("Nairobi");

  // Faster than a test, or a person, could react to seeing the card.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector("[aria-label=Question]")?.textContent !== "Capital of Ghana") return;
      observer.disconnect();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  });
  await page.keyboard.press("4");
  await expect(page.getByRole("group", { name: "Answer" })).toHaveText("Accra");
});

test("trashing a note moves on to the next one in the list", async ({ page }) => {
  await open(page, "Notes");
  for (const title of ["First", "Second", "Third"]) await writeNote(page, title, `About ${title}`);
  await noteInList(page, "Second").getByRole("button").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Second");
  await press(page.getByRole("button", { name: "Move to trash" }));
  await expect(noteInList(page, "Second")).toHaveCount(0);
  await expect(noteInList(page, "First").getByRole("button")).toBeFocused();
});

test("deleting saved links keeps focus on the page", async ({ page }) => {
  await open(page, "Saved");
  for (const name of ["Ants", "Bees"]) {
    await page.getByRole("button", { name: "Save a link" }).click();
    await page.getByLabel("Link", { exact: true }).fill(`https://example.com/${name}`);
    await page.getByLabel("Title").fill(name);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await press(page.getByRole("button", { name: "Delete Bees" }));
  await expect(page.getByRole("button", { name: "Mark Ants as read" })).toBeFocused();
  await press(page.getByRole("button", { name: "Delete Ants" }));
  await expect(page.getByRole("heading", { level: 1, name: "Saved" })).toBeFocused();
});

test("tags are edited without a mouse", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await open(page, "Notes");
  await writeNote(page, "Cells", "Mitochondria");
  await page.getByRole("textbox", { name: "Add tag" }).fill("exam");
  await page.getByRole("textbox", { name: "Add tag" }).press("Enter");

  const sidebar = page.getByRole("navigation", { name: "Notebooks and tags" });
  await press(sidebar.getByRole("button", { name: "exam", exact: true }));
  await expect(sidebar.getByRole("button", { name: "exam", exact: true })).toHaveAttribute("aria-pressed", "true");
  await press(sidebar.getByRole("button", { name: "Edit tag exam" }));
  const dialog = page.getByRole("dialog", { name: "Edit tag" });
  await dialog.getByLabel("Tag name").fill("finals");
  await page.keyboard.press("Tab"); // to the chosen colour
  await expect(dialog.getByRole("radio", { name: "slate" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "red" })).toBeChecked();
  await press(dialog.getByRole("button", { name: "Save" }));
  await expect(sidebar.getByRole("button", { name: "Edit tag finals" })).toBeFocused();
});

test("several cards are added in a row", async ({ page }) => {
  await open(page, "Study");
  await page.getByRole("button", { name: "New deck" }).click();
  await page.getByLabel("Deck name").fill("Capitals");
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Capitals", exact: true }).click();
  await page.getByRole("button", { name: "Add card" }).click();
  const dialog = page.getByRole("dialog", { name: "New card" });
  for (const [front, back, status] of [["Kenya", "Nairobi", "1 card added"], ["Ghana", "Accra", "2 cards added"]]) {
    await expect(dialog.getByLabel("Front")).toBeFocused();
    await page.keyboard.type(front);
    await dialog.getByLabel("Back").fill(back);
    await press(dialog.getByRole("button", { name: "Add another" }));
    await expect(dialog.getByRole("status")).toHaveText(status);
  }
  await expect(dialog.getByLabel("Front")).toBeFocused();
});

test("the theme is chosen with the arrow keys", async ({ page }) => {
  await page.goto("/app/settings");
  const theme = page.getByRole("radiogroup", { name: "Theme" });
  await theme.getByRole("radio", { name: "System" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(theme.getByRole("radio", { name: "Dark" })).toBeChecked();
  await expect(page.locator("html")).toHaveClass(/dark/);
});
