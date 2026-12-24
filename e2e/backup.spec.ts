import { expect, newAccount, noteInList, register, test, writeNote } from "./helpers";

test("a backup is downloaded and restored into another account", async ({ page, account, browser }, testInfo) => {
  expect(account.email).toBeTruthy();
  const main = page.getByRole("navigation", { name: "Main" });
  await main.getByRole("link", { name: "Notes", exact: true }).click();
  await writeNote(page, "Backed up", "Worth keeping.");
  await page.goto("/app/settings");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download full backup (JSON)" }).click();
  const file = testInfo.outputPath("backup.json");
  await (await downloading).saveAs(file);

  const elsewhere = await browser.newPage();
  await register(elsewhere, newAccount());
  await elsewhere.goto("/app/settings");
  const input = elsewhere.getByLabel("Backup file to restore");
  await input.setInputFiles({ name: "other.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(elsewhere.getByText("This file is not a Nook backup")).toBeVisible();
  await input.setInputFiles(file);
  await expect(elsewhere.getByText("Restored: 1 added, 0 updated, 0 already up to date.")).toBeVisible();
  await elsewhere.goto("/app/notes");
  await expect(noteInList(elsewhere, "Backed up")).toBeVisible();
  await elsewhere.close();
});
