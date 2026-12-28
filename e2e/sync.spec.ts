import { expect, noteInList, secondDevice, syncNow, synced, test, writeNote } from "./helpers";

test("notes written offline survive a reload and reach another device", async ({ page, context, account, browser }) => {
  // Offline use starts once the service worker has stored the app.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await synced(page);
  await context.setOffline(true);

  await page.goto("/app/notes");
  await writeNote(page, "On the train", "No signal in the tunnel.");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Note content" })).toHaveValue("No signal in the tunnel.");
  await expect(page.getByRole("button", { name: /^Offline · \d+ changes? waiting/ })).toBeVisible();

  await context.setOffline(false);
  await synced(page);

  const other = await secondDevice(browser, account);
  await other.page.goto("/app/notes");
  await expect(noteInList(other.page, "On the train")).toBeVisible();
  await other.context.close();
});

test("edits to one note on two devices are merged", async ({ page, account, browser }) => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Notes" }).click();
  await writeNote(page, "Packing", "- [ ] Passport\n- [ ] Charger");
  await syncNow(page);

  const other = await secondDevice(browser, account);
  await other.page.goto("/app/notes");
  await noteInList(other.page, "Packing").getByRole("button").click();

  // Both change the note before either hears from the other.
  await page.context().setOffline(true);
  await other.context.setOffline(true);
  const here = page.getByRole("textbox", { name: "Note content" });
  const there = other.page.getByRole("textbox", { name: "Note content" });
  await here.fill("- [x] Passport\n- [ ] Charger");
  await there.fill("- [ ] Passport\n- [x] Charger");
  await expect(page.getByRole("button", { name: /^Offline · 1 change waiting/ })).toBeVisible();
  await expect(other.page.getByRole("button", { name: /^Offline · 1 change waiting/ })).toBeVisible();

  await page.context().setOffline(false);
  await synced(page);
  await other.context.setOffline(false);
  await expect(there).toHaveValue("- [x] Passport\n- [x] Charger");
  await synced(other.page);
  await syncNow(page);
  await expect(here).toHaveValue("- [x] Passport\n- [x] Charger");
  await expect(noteInList(page, "conflict copy")).toHaveCount(0);
  await other.context.close();
});

test("a notebook made inside one that another device deletes is still there", async ({ page, context, account, browser }) => {
  await page.setViewportSize({ width: 1400, height: 900 }); // wide enough for the notebook list
  await page.goto("/app/notes");
  const sidebar = page.getByRole("navigation", { name: "Notebooks and tags" });
  await sidebar.getByRole("button", { name: "New notebook" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Science");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await syncNow(page);

  const other = await secondDevice(browser, account);
  await other.page.setViewportSize({ width: 1400, height: 900 });
  await other.page.goto("/app/notes");
  const theirs = other.page.getByRole("navigation", { name: "Notebooks and tags" });
  await expect(theirs.getByRole("button", { name: "Edit Science" })).toBeVisible();

  await context.setOffline(true);
  await sidebar.getByRole("button", { name: "Edit Science" }).click();
  await page.getByRole("button", { name: "Sub-notebook" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Biology");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(sidebar.getByRole("button", { name: "Edit Biology" })).toBeAttached();

  await theirs.getByRole("button", { name: "Edit Science" }).click();
  await other.page.getByRole("button", { name: "Delete", exact: true }).click();
  await other.page.getByRole("button", { name: "Delete notebook, keep notes" }).click();
  await expect(theirs.getByRole("button", { name: "Edit Science" })).toHaveCount(0);
  await syncNow(other.page);

  await context.setOffline(false);
  await expect(sidebar.getByRole("button", { name: "Edit Science" })).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "Edit Biology" })).toBeAttached();
  await other.context.close();
});
