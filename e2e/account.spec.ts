import { expect, newAccount, register, secondDevice, signIn, synced, test } from "./helpers";

test("sign up, sign out and sign back in", async ({ page }) => {
  const account = newAccount();
  await register(page, account);

  await page.goto("/app/settings");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);

  await signIn(page, account);
  await expect(page.getByRole("heading", { level: 1, name: /, Ada\.$/ })).toBeVisible();
});

test("a wrong password is refused", async ({ page, account, browser }) => {
  await expect(page).toHaveURL(/\/app$/);
  const elsewhere = await browser.newPage();
  await signIn(elsewhere, { ...account, password: "not the password" });
  await expect(elsewhere.getByRole("alert").filter({ hasText: /password/i })).toBeVisible();
  await expect(elsewhere).toHaveURL(/\/login$/);
  await elsewhere.close();
});

test("signing out while offline is finished once the browser is back online", async ({ page, context, browser, account }) => {
  const other = await secondDevice(browser, account);
  await page.goto("/app/settings");
  await synced(page);
  await page.evaluate(() => navigator.serviceWorker.ready); // serves the pages while offline

  await context.setOffline(true);
  await page.getByRole("button", { name: "Sign out of all devices" }).click();
  await expect(page.getByText("Your other devices will be signed out")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  // The session cookie is still there, so only the server can end the session.
  await context.setOffline(false);
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(async () => (await context.cookies()).some((c) => c.name === "nook_session")).toBe(false);

  await other.page.goto("/app");
  await expect(other.page).toHaveURL(/\/login$/);
  await other.context.close();

  await signIn(page, account);
  await expect(page.getByRole("heading", { level: 1, name: /, Ada\.$/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: /, Ada\.$/ })).toBeVisible();
});
