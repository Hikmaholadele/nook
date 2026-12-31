import type { Page } from "@playwright/test";
import { expect, test, writeNote } from "./helpers";

const FAILED = "That could not be saved on this device. Try again or free up space.";

/** Makes every write to the local database fail as on a full device, or work again. */
const setStorageFull = (page: Page, full: boolean) =>
  page.evaluate((full) => {
    const store = IDBObjectStore.prototype as IDBObjectStore & { realPut?: IDBObjectStore["put"] };
    store.realPut ??= store.put;
    store.put = full
      ? () => {
          throw new DOMException("The device is full", "QuotaExceededError");
        }
      : store.realPut;
  }, full);

test("a dialog says when it cannot save, and keeps what was typed", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await page.goto("/app/bookmarks?new=1");
  const dialog = page.getByRole("dialog", { name: "Save a link" });
  await dialog.getByLabel("Link").fill("https://example.com/article");
  await dialog.getByLabel("Title").fill("Worth reading");
  await setStorageFull(page, true);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(FAILED);
  await expect(dialog.getByLabel("Title")).toHaveValue("Worth reading");

  await setStorageFull(page, false);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("link", { name: "Worth reading", exact: true })).toBeVisible();
});

test("a button outside a dialog says when its change cannot be saved", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await page.goto("/app/notes");
  await writeNote(page, "Groceries", "Milk");
  await setStorageFull(page, true);
  await page.getByRole("button", { name: "Pin", exact: true }).click();
  await expect(page.getByText(FAILED)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Pin", exact: true })).toBeVisible();
});
