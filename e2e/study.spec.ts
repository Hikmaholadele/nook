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
