import { expect, test, writeNote } from "./helpers";

test("lines in a note become flashcards and are reviewed with the keyboard", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Notes" }).click();
  await writeNote(page, "Capitals", "Capital of Kenya :: Nairobi\nCapital of Ghana :: Accra");

  await page.getByRole("button", { name: "Make flashcards" }).click();
  const dialog = page.getByRole("dialog", { name: "Make flashcards from this note" });
  await dialog.getByRole("button", { name: "Add 2 cards" }).click();
  await expect(page.getByText("Added 2 flashcards.")).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Study" }).click();
  await page.getByRole("link", { name: "Study 2 cards" }).click();

  // Exact, because the note list on the previous screen holds the same words.
  const shown = (text: string) => page.getByText(text, { exact: true });
  for (const [question, answer] of [["Capital of Kenya", "Nairobi"], ["Capital of Ghana", "Accra"]]) {
    await expect(shown(question)).toBeVisible();
    await expect(shown(answer)).toHaveCount(0);
    await page.keyboard.press("Space");
    await expect(shown(answer)).toBeVisible();
    await page.keyboard.press("4"); // Easy: known, so not again today
  }
  await expect(page.getByRole("heading", { name: "Session complete" })).toBeVisible();
  await expect(page.getByText("You reviewed 2 cards.")).toBeVisible();

  // Undo brings the last card back.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(shown("Capital of Ghana")).toBeVisible();
});

test("cards are skipped until tomorrow or suspended during a review", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await page.clock.install({ time: new Date("2026-03-10T12:00:00") });
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Notes" }).click();
  await writeNote(page, "Capitals", "Capital of Kenya :: Nairobi\nCapital of Ghana :: Accra");
  await page.getByRole("button", { name: "Make flashcards" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add 2 cards" }).click();
  await expect(page.getByText("Added 2 flashcards.")).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Study" }).click();
  await page.getByRole("link", { name: "Study 2 cards" }).click();

  const question = page.getByRole("group", { name: "Question" });
  await expect(question).toHaveText("Capital of Kenya");
  await page.keyboard.press("s");
  await expect(question).toHaveText("Capital of Ghana");
  await expect(question).toBeFocused();
  await expect(page.getByText("Skipped until tomorrow: Capital of Kenya")).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(question).toHaveText("Capital of Kenya");
  await expect(question).toBeFocused();
  await page.getByRole("button", { name: "Skip until tomorrow" }).click();
  await expect(question).toHaveText("Capital of Ghana");
  await page.getByRole("button", { name: "Suspend card" }).click();
  await expect(page.getByRole("heading", { name: "Session complete" })).toBeFocused();
  await expect(page.getByText(/^Nothing else is due today\./)).toBeVisible();

  // The next day the skipped card is back; the suspended one is not.
  await page.clock.setSystemTime(new Date("2026-03-11T08:00:00"));
  await page.goto("/app/study/review");
  await expect(question).toHaveText("Capital of Kenya");
  await expect(page.getByText("Left: 1 new, 0 learning, 0 due")).toBeAttached();
});

test("the cards of one note are studied from the note", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Notes" }).click();
  for (const [title, line] of [["Capitals", "Capital of Kenya :: Nairobi"], ["Verbs", "To be :: Ser"]]) {
    await writeNote(page, title, line);
    await expect(page.getByRole("link", { name: /^Study \d/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Make flashcards" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Add 1 card" }).click();
    await expect(page.getByRole("link", { name: "Study 1 card" })).toBeVisible();
  }

  await page.getByRole("link", { name: "Study 1 card" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Review: Verbs" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Question" })).toHaveText("To be");
  await page.keyboard.press("Space");
  await page.keyboard.press("4");
  // The other note's card is still due, but is not part of this session.
  await expect(page.getByRole("heading", { name: "Session complete" })).toBeVisible();

  await page.getByRole("link", { name: "Back to note" }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Verbs");
  await expect(page.getByText("1 flashcard", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Study \d/ })).toHaveCount(0);
});

test("a deck is deleted with its button, after a confirmation", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await page.goto("/app/study");
  await page.getByRole("button", { name: "New deck" }).click();
  await page.getByLabel("Deck name").fill("Capitals");
  await page.getByRole("button", { name: "Create deck" }).click();
  await page.getByRole("button", { name: "Delete Capitals" }).click();
  await page.getByRole("dialog", { name: "Delete deck?" }).getByRole("button", { name: "Delete deck" }).click();
  await expect(page.getByRole("heading", { name: "No decks yet" })).toBeVisible();
});
