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

for (const leaving of ["reloading", "closing the tab"]) {
  test(`the last words typed are kept when ${leaving} straight away`, async ({ page, context }) => {
    await writeNote(page, "Ideas", "First thought.");
    const url = page.url();
    await page.getByRole("textbox", { name: "Note content" }).pressSequentially(" And one more.");
    let next = page;
    if (leaving === "reloading") await page.reload();
    else {
      await page.close({ runBeforeUnload: true });
      next = await context.newPage();
      await next.goto(url);
    }
    await expect(next.getByRole("textbox", { name: "Note content" })).toHaveValue("First thought. And one more.");
  });
}

test("an earlier version of a note can be restored", async ({ page }) => {
  const draft = Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1} of the draft.`).join("\n");
  await writeNote(page, "Essay", draft);
  const content = page.getByRole("textbox", { name: "Note content" });
  await expect(noteInList(page, "Essay")).toContainText("Paragraph 1");
  await content.fill("Starting over.");
  await expect(noteInList(page, "Essay")).toContainText("Starting over.");

  await page.getByRole("button", { name: "Version history" }).click();
  const dialog = page.getByRole("dialog", { name: "Version history" });
  await expect(dialog.getByRole("deletion")).toHaveCount(20);
  await expect(dialog.getByRole("insertion")).toHaveText(/Starting over\./);
  await dialog.getByRole("button", { name: "Restore this version" }).click();
  await expect(content).toHaveValue(draft);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(content).toHaveValue("Starting over.");
});

test("notebooks stay open or closed between visits", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 }); // wide enough for the notebook list
  const sidebar = page.getByRole("navigation", { name: "Notebooks and tags" });
  const biology = sidebar.locator("[data-notebook-id]", { hasText: "Biology" });

  await sidebar.getByRole("button", { name: "New notebook" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Science");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await sidebar.getByRole("button", { name: "Edit Science" }).click();
  await page.getByRole("button", { name: "Sub-notebook" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Biology");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(biology).toBeVisible();

  await page.reload();
  await expect(biology).toBeVisible();

  await sidebar.getByRole("button", { name: "Collapse Science" }).click();
  await expect(biology).toHaveCount(0);
  await page.reload();
  await expect(sidebar.getByRole("button", { name: "Expand Science" })).toBeVisible();
  await expect(biology).toHaveCount(0);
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
  await expect(page.getByText("This note is in the trash.")).toHaveCount(0); // saved, so safe to leave the page
  await page.goto("/app/notes");
  await expect(noteInList(page, "Shopping")).toBeVisible();
});

test("the notes list can be sorted, and stays that way", async ({ page }) => {
  for (const title of ["Atoms", "Lecture 10", "Lecture 2"]) await writeNote(page, title, "Text");
  const titles = page.getByRole("region", { name: "Notes" }).getByRole("listitem").locator("p:first-child");
  await expect(titles).toHaveText(["Lecture 2", "Lecture 10", "Atoms"]); // edited last first

  await page.getByRole("combobox", { name: "Sort notes by" }).selectOption("Date created");
  await noteInList(page, "Lecture 10").getByRole("button").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Lecture 10"); // open, so safe to type
  await page.getByRole("textbox", { name: "Note content" }).fill("Edited");
  await expect(noteInList(page, "Lecture 10")).toContainText("Edited");
  await expect(titles).toHaveText(["Lecture 2", "Lecture 10", "Atoms"]);

  await page.getByRole("combobox", { name: "Sort notes by" }).selectOption("Title");
  await expect(titles).toHaveText(["Atoms", "Lecture 2", "Lecture 10"]);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Sort notes by" })).toHaveValue("title");
  await writeNote(page, "Botany", "Text");
  await expect(titles).toHaveText(["Atoms", "Botany", "Lecture 2", "Lecture 10"]);
});
