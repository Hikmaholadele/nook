import { expect, noteInList, test, writeNote } from "./helpers";

test.beforeEach(async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Notes" }).click();
});

test("a note is saved as you type and can be found by searching", async ({ page }) => {
  await writeNote(page, "Photosynthesis", "Chlorophyll absorbs **red** and blue light.");
  await page.getByRole("textbox", { name: "Add tag" }).fill("biology");
  await page.getByRole("textbox", { name: "Add tag" }).press("Enter");
  await expect(page.getByRole("button", { name: "Remove tag biology" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Photosynthesis");
  await expect(page.getByRole("textbox", { name: "Note content" })).toHaveValue(/Chlorophyll absorbs/);
  await expect(page.getByRole("button", { name: "Remove tag biology" })).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Search" }).click();
  // With a typo.
  await page.getByRole("searchbox", { name: "Search" }).fill("clorophyll");
  await page.getByRole("main").getByRole("link", { name: /Photosynthesis/ }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Photosynthesis");
});

test("a trashed note can be brought back, by undo or from the trash", async ({ page }) => {
  await writeNote(page, "Shopping", "Milk");

  await page.getByRole("button", { name: "Move to trash" }).click();
  await expect(noteInList(page, "Shopping")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(noteInList(page, "Shopping")).toBeVisible();

  await noteInList(page, "Shopping").getByRole("button").click();
  await page.getByRole("button", { name: "Move to trash" }).click();
  await expect(noteInList(page, "Shopping")).toHaveCount(0);

  await page.goto("/app/notes?view=trash");
  await noteInList(page, "Shopping").getByRole("button").click();
  await page.getByRole("button", { name: "Restore" }).click();
  await page.goto("/app/notes");
  await expect(noteInList(page, "Shopping")).toBeVisible();
});
