import { expect, newAccount, register, signIn, test } from "./helpers";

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
