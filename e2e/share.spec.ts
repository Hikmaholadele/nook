import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, newAccount, synced, test } from "./helpers";

const { share_target: target } = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8")) as {
  share_target: { action: string; params: Record<"title" | "text" | "url", string> };
};

/** Opens Nook as the system does when another app shares something with it. */
const share = (page: Page, fields: { title?: string; text?: string; url?: string }) => {
  const query = new URLSearchParams(Object.entries(fields).map(([k, v]) => [target.params[k as keyof typeof fields], v]));
  return page.goto(`${target.action}?${query}`);
};

const form = (page: Page) => page.getByRole("dialog", { name: "Save a link" });

async function expectForm(page: Page, link: string, title: string, notes = "") {
  await expect(form(page).getByLabel("Link")).toHaveValue(link);
  await expect(form(page).getByLabel("Title")).toHaveValue(title);
  await expect(form(page).getByLabel("Notes")).toHaveValue(notes);
}

test("save a link shared from another app", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await share(page, { title: "Forgetting curve", text: "Worth a read: https://example.com/curve?a=1&b=2" });
  await expectForm(page, "https://example.com/curve?a=1&b=2", "Forgetting curve", "Worth a read:");
  await form(page).getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("link", { name: "Forgetting curve", exact: true })).toHaveAttribute("href", "https://example.com/curve?a=1&b=2");
  await expect(page).toHaveURL(/\/app\/bookmarks$/); // reloading does not ask again
  await expect(form(page)).toBeHidden();
});

test("a link shared while signed out is still there after signing in", async ({ page, account, browser }) => {
  await expect(page).toHaveURL(/\/app$/);
  const context = await browser.newContext();
  const elsewhere = await context.newPage();
  await share(elsewhere, { title: "Spacing effect", url: "https://example.com/spacing" });
  await expect(elsewhere).toHaveURL(/\/login\?next=/);
  await elsewhere.getByLabel("Email").fill(account.email);
  await elsewhere.getByLabel("Password", { exact: true }).fill(account.password);
  await elsewhere.getByRole("button", { name: "Sign in" }).click();
  await expectForm(elsewhere, "https://example.com/spacing", "Spacing effect");
  await context.close();
});

test("a link shared before having an account is still there after signing up", async ({ page }) => {
  const account = newAccount();
  await share(page, { title: "Spacing effect", url: "https://example.com/spacing" });
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill(account.name);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expectForm(page, "https://example.com/spacing", "Spacing effect");
});

test("save shared links offline", async ({ page, context, account }) => {
  expect(account.email).toBeTruthy();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload(); // from here on the service worker answers
  await synced(page);
  // The page kept for offline use was last opened for another link.
  await share(page, { title: "First", url: "https://example.com/first" });
  await expectForm(page, "https://example.com/first", "First");

  await context.setOffline(true);
  await share(page, { title: "Second", url: "https://example.com/second" });
  await expectForm(page, "https://example.com/second", "Second");
  await form(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("link", { name: "Second", exact: true })).toBeVisible();

  await context.setOffline(false);
  await synced(page);
});
