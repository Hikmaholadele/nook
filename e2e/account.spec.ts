import { expect, newAccount, noteInList, register, secondDevice, signIn, syncNow, synced, test, writeNote } from "./helpers";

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

test("other tabs follow when one tab signs out and another account signs in", async ({ page, context, account }) => {
  await page.goto("/app/notes");
  await writeNote(page, "Written by the first account", "Private");
  await synced(page);
  const otherTab = await context.newPage();
  await otherTab.goto("/app/notes");
  await expect(noteInList(otherTab, "Written by the first account")).toBeVisible();

  await page.goto("/app/settings");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(otherTab).toHaveURL(/\/login$/);
  await expect(otherTab.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  // Signing in on top of a session leaves the first account's tab open.
  await signIn(otherTab, account);
  await expect(otherTab).toHaveURL(/\/app$/);
  await otherTab.goto("/app/notes");
  await expect(noteInList(otherTab, "Written by the first account")).toBeVisible();
  const second = { ...newAccount(), name: "Ada Second" };
  await register(page, second);
  await expect(otherTab).toHaveURL(/\/app$/);
  await otherTab.goto("/app/settings");
  await expect(otherTab.getByText(second.email)).toBeVisible();

  await otherTab.goto("/app/notes");
  await writeNote(otherTab, "Written by the second account", "Also private");
  await syncNow(otherTab);
  await page.goto("/app/notes");
  await expect(noteInList(page, "Written by the second account")).toBeVisible();
  await expect(noteInList(page, "Written by the first account")).toHaveCount(0);
});

test("says so when the browser does not open its storage", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await page.addInitScript(() => {
    if (sessionStorage.getItem("storage-works")) return;
    IDBFactory.prototype.open = () => {
      throw new DOMException("Refused", "UnknownError");
    };
  });
  await page.goto("/app/notes");
  await expect(page.getByRole("alert").getByRole("heading", { name: "Nook could not open its storage" })).toBeVisible();
  await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0);

  await page.evaluate(() => sessionStorage.setItem("storage-works", "1"));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "New note" }).first()).toBeVisible();
});
