import { expect, restoreStudyHistory, test } from "./helpers";

test("past reviews show as a heatmap and as retention per deck", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await restoreStudyHistory(page);
  await page.goto("/app/study");
  await expect(page.getByText("20 reviews on 10 days. Longest streak: 10 days.")).toBeVisible();

  // Weakest deck first; the one without reviews is left out.
  const rows = page.getByRole("table").filter({ hasText: "Remembered" }).getByRole("row");
  await expect(rows).toHaveText([/Deck/, /Verbs\s*60%\s*10/, /Capitals\s*100%\s*10/]);

  // With the keyboard: starts at today, one day back per arrow up, one week per arrow left.
  const chart = page.getByRole("group", { name: /^Reviews per day/ });
  const spoken = page.getByRole("main").getByRole("status").filter({ hasText: /review/i });
  await chart.focus();
  await expect(spoken).toHaveText(/^2 reviews, /);
  await page.keyboard.press("ArrowUp");
  await expect(spoken).toHaveText(/^2 reviews, /);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(spoken).toHaveText(/^No reviews, /);
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowDown"); // there is no tomorrow
  await expect(spoken).toHaveText(/^2 reviews, /);
  await chart.blur();

  // With the mouse.
  const days = page.getByTestId("heatmap-days");
  await days.hover({ position: { x: 5, y: 5 } });
  await expect(page.getByText(/^No reviews · Monday, /)).toBeVisible();
  await page.getByRole("heading", { level: 1 }).hover();
  await expect(page.getByText(/^20 reviews on 10 days/)).toBeVisible();

  await rows.getByRole("link", { name: "Verbs" }).click();
  await expect(page.getByRole("heading", { name: "Retention, last 12 weeks" })).toBeVisible();
  await expect(page.getByText("Remembered in 60% of 10 reviews of cards that were due.")).toBeVisible();
});

test("on a phone the heatmap starts at the most recent weeks", async ({ page, account }) => {
  expect(account.email).toBeTruthy();
  await page.setViewportSize({ width: 375, height: 720 });
  await restoreStudyHistory(page);
  await page.goto("/app/study");
  const chart = page.getByRole("group", { name: /^Reviews per day/ });
  await expect(chart).toBeVisible();
  const atEnd = () => chart.evaluate((el) => el.scrollLeft > 0 && el.scrollLeft + el.clientWidth >= el.scrollWidth - 1);
  await expect.poll(atEnd).toBe(true);
  await chart.focus();
  await page.keyboard.press("Home");
  await expect.poll(() => chart.evaluate((el) => el.scrollLeft)).toBe(0);
  // Only the chart scrolls sideways, and a long deck name does not push its card off the screen.
  const deck = await page.getByRole("listitem").filter({ hasText: "Untouched" }).boundingBox();
  expect(deck!.x + deck!.width).toBeLessThanOrEqual(375);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
