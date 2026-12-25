import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, noteInList, synced, test } from "./helpers";

/** A real PNG, so that the browser's own decoder and encoder are part of the test. */
async function drawPng(page: Page, width: number, height: number): Promise<Buffer> {
  const url = await page.evaluate(
    ([w, h]) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
      const context = canvas.getContext("2d")!;
      context.fillStyle = "teal";
      context.fillRect(0, 0, w, h / 2);
      return canvas.toDataURL("image/png");
    },
    [width, height],
  );
  return Buffer.from(url.split(",")[1], "base64");
}

test("a folder of notes is imported with its images", async ({ page, account }, testInfo) => {
  expect(account.email).toBeTruthy();
  const vault = testInfo.outputPath("Vault");
  await mkdir(path.join(vault, "Trips"), { recursive: true });
  await mkdir(path.join(vault, "assets"));
  await writeFile(path.join(vault, "Trips", "Lisbon.md"), "![Tram](../assets/the%20tram.png)\n\n![[map.png]]\n\n![](lost.png)\n");
  await writeFile(path.join(vault, "assets", "the tram.png"), await drawPng(page, 40, 30));
  await writeFile(path.join(vault, "assets", "map.png"), await drawPng(page, 2400, 1200));

  await page.goto("/app/settings");
  const folder = page.getByLabel("Folder of Markdown notes to import");
  await folder.setInputFiles(vault);
  await expect(
    page.getByText("Imported 1 note, 2 images, 2 new notebooks. 1 image could not be found or read."),
  ).toBeVisible();
  await folder.setInputFiles(vault);
  await expect(page.getByText("Nothing new to import: 1 note already existed.")).toBeVisible();

  await page.goto("/app/notes");
  await noteInList(page, "Lisbon").click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const width = (name: string) =>
    page.getByRole("img", { name, exact: true }).evaluate((img: HTMLImageElement) => img.naturalWidth);
  await expect.poll(() => width("Tram")).toBe(40);
  await expect.poll(() => width("map")).toBe(2000); // scaled down to the largest size kept
  await synced(page);
});
