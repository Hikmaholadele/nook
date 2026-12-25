import { randomInt, randomUUID } from "node:crypto";
import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

export { expect };

export interface Account {
  name: string;
  email: string;
  password: string;
}

export const newAccount = (): Account => ({
  name: "Ada Lovelace",
  email: `ada-${randomUUID()}@example.com`,
  password: "correct horse battery",
});

/**
 * Every test comes from its own client address. New accounts are limited per
 * address, and tests should not use up each other's allowance.
 */
const clientAddress = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

export const test = base.extend<{ account: Account }>({
  extraHTTPHeaders: async ({}, provide) => provide({ "x-forwarded-for": clientAddress() }),
  /** A new account, already signed in on `page`. */
  account: async ({ page }, provide) => {
    const account = newAccount();
    await register(page, account);
    await provide(account);
  },
});

export async function register(page: Page, account: Account) {
  await page.goto("/register");
  await page.getByLabel("Name").fill(account.name);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /, Ada\.$/ })).toBeVisible();
}

export async function signIn(page: Page, account: Account) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Signs the account in on a second device: a browser that shares nothing with the first. */
export async function secondDevice(
  browser: Browser,
  account: Account,
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": clientAddress() } });
  const page = await context.newPage();
  await signIn(page, account);
  await expect(page.getByRole("heading", { level: 1, name: /, Ada\.$/ })).toBeVisible();
  return { page, context };
}

export async function writeNote(page: Page, title: string, content: string) {
  await page.getByRole("button", { name: "New note" }).first().click();
  // The note open before this one stays on the page until the new one is ready.
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("");
  await expect(page.getByRole("textbox", { name: "Note content" })).toHaveValue("");
  await page.getByRole("textbox", { name: "Title" }).fill(title);
  await page.getByRole("textbox", { name: "Note content" }).fill(content);
  await expect(noteInList(page, title)).toBeVisible(); // the list shows what is saved
}

export const noteInList = (page: Page, title: string) =>
  page.getByRole("region", { name: "Notes" }).getByRole("listitem").filter({ hasText: title });

/** Waits until everything on this device has reached the server. */
export async function synced(page: Page) {
  await expect(page.getByRole("button", { name: /^Synced / })).toBeVisible();
}

/** Syncs now instead of waiting for the next scheduled one. */
export async function syncNow(page: Page) {
  const reply = page.waitForResponse((r) => r.url().endsWith("/api/sync"));
  await page.getByRole("button", { name: /^(Synced |\d+ changes? to sync)/ }).click();
  await reply;
  await synced(page);
}

const DAY = 86_400_000;

/** Two decks studied for a while: reviews on ten days, the last one today. */
function studyHistory() {
  const now = Date.now();
  const record = (id: string) => ({ id, createdAt: now - 60 * DAY, updatedAt: now - DAY, deletedAt: null });
  const deck = (name: string) => ({ ...record(crypto.randomUUID()), name, description: "" });
  const card = (deckId: string, front: string) => ({
    ...record(crypto.randomUUID()),
    deckId,
    noteId: null,
    front,
    back: "Answer",
    suspended: false,
    state: "review",
    due: now + 5 * DAY,
    interval: 5,
    ease: 2.5,
    reps: 10,
    lapses: 0,
    step: 0,
    lastReviewedAt: now,
  });
  const decks = [deck("Capitals"), deck("Verbs"), deck("Untouched, with a name far too long for the width of a phone")];
  const cards = [card(decks[0].id, "Capital of Kenya"), card(decks[1].id, "To be")];
  const answer = (cardId: string, daysAgo: number, rating: number) => ({
    ...record(crypto.randomUUID()),
    cardId,
    rating,
    reviewedAt: now - daysAgo * DAY,
    stateBefore: "review",
    intervalBefore: 1,
    intervalAfter: 2,
    durationMs: 4000,
  });
  const days = Array.from({ length: 10 }, (_, i) => i);
  return {
    format: "nook-backup",
    version: 1,
    exportedAt: new Date(now).toISOString(),
    data: {
      decks,
      cards,
      reviewLogs: [
        ...days.map((d) => answer(cards[0].id, d, 3)), // 100%
        ...days.map((d) => answer(cards[1].id, d, d < 4 ? 1 : 3)), // 60%
      ],
    },
  };
}

/** Fills the signed-in account with that history. */
export async function restoreStudyHistory(page: Page) {
  await page.goto("/app/settings");
  await page.getByLabel("Backup file to restore").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(studyHistory())),
  });
  await expect(page.getByText("Restored: 25 added")).toBeVisible();
}
