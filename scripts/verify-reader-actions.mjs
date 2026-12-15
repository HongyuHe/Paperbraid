import assert from "node:assert/strict";
import { copyFile, mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { createFixture } from "./create-fixture.js";
import { startServer } from "../server/app.js";

const directory = await mkdtemp(path.join(os.tmpdir(), "paperbraid-reader-actions-"));
const output = path.resolve("output/playwright/reader-actions");
await mkdir(output, { recursive: true });
const service = await startServer({ home: path.join(directory, "home"), port: 0 });
const browser = await chromium.launch({ channel: "chromium", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
page.setDefaultTimeout(10000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const nativeCopy = () => page.keyboard.press("ControlOrMeta+c");
const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
const checks = [];

async function checkAnnotationWidth() {
  const annotations = page.getByRole("complementary", { name: "Annotations" });
  const divider = annotations.getByRole("separator", { name: "Resize annotations" });
  const width = async () => (await annotations.boundingBox()).width;
  const initial = await width();
  const sheet = page.locator('.pdf-page[data-page="2"]');
  const position = () => sheet.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return (node.closest(".reader-scroll").getBoundingClientRect().top + 32 - box.top) / box.height;
  });
  const dragBy = async (dx) => {
    const box = await divider.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 15 });
  };
  const pageInput = page.getByRole("textbox", { name: "Page number" });
  await pageInput.fill("2");
  await pageInput.press("Enter");
  await sheet.locator("canvas:not(.unrendered)").waitFor();
  await page.locator(".reader-scroll").evaluate((node) => { node.scrollTop += 110; });
  const before = await position();
  assert.ok(before > 0.05 && before < 0.5);
  const originalPdfWidth = (await sheet.boundingBox()).width;
  await dragBy(-125);
  assert.equal(await width(), initial + 125);
  assert.ok(await sheet.locator("canvas:not(.unrendered)").isVisible());
  await page.mouse.up();
  await page.waitForFunction((expected) => Math.abs(document.querySelector(".pdf-page").clientWidth - expected) <= 1, originalPdfWidth - 125);
  await sheet.locator("canvas:not(.unrendered)").waitFor();
  assert.equal(await pageInput.inputValue(), "2");
  assert.ok(Math.abs(await position() - before) < 0.003);
  await page.reload();
  await divider.waitFor();
  await sheet.locator("canvas:not(.unrendered)").waitFor();
  assert.equal(await pageInput.inputValue(), "2");
  assert.equal(await width(), initial + 125);
  await divider.press("ArrowLeft");
  assert.equal(await width(), initial + 141);
  await divider.press("ArrowRight");
  assert.equal(await width(), initial + 125);
  await page.setViewportSize({ width: 870, height: 960 });
  await page.waitForFunction(() => {
    const reader = document.querySelector(".reader-scroll");
    const padding = getComputedStyle(reader.querySelector(".reader-pages"));
    const available = reader.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight);
    return document.querySelector(".right-sidebar").clientWidth < 400 &&
      Math.abs(reader.querySelector(".pdf-page").clientWidth - available) <= 1;
  });
  assert.ok((await page.locator(".reader-scroll").boundingBox()).width >= 310);
  // Deliver a pending scroll before ResizeObserver measures the wider window.
  await page.locator(".reader-scroll").evaluate((reader) => {
    window.addEventListener("resize", () => reader.dispatchEvent(new Event("scroll")), { once: true });
  });
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.waitForFunction((expected) => document.querySelector(".right-sidebar").offsetWidth === expected, initial + 125);
  await divider.dblclick();
  assert.equal(await width(), initial);
  await divider.press("Home");
  assert.equal(await width(), Number(await divider.getAttribute("aria-valuemin")));
  await divider.press("End");
  assert.equal(await width(), Number(await divider.getAttribute("aria-valuemax")));
  await divider.press("Enter");
  assert.equal(await width(), initial);
  await page.waitForFunction((expected) => Math.abs(document.querySelector(".pdf-page").clientWidth - expected) <= 1, originalPdfWidth);
  assert.equal(await pageInput.inputValue(), "2");
  assert.ok(Math.abs(await position() - before) < 0.003);
  checks.push("The annotation divider resizes the fitted PDF in place, remembers its width after reload, adapts to a narrower window and supports keyboard resizing and reset.");
}

try {
  const file = path.join(directory, "read.pdf");
  const other = path.join(directory, "other.pdf");
  if (process.argv[2]) await copyFile(process.argv[2], file);
  else await createFixture(file);
  await copyFile(process.argv[3] || file, other);
  const paper = await service.store.openPaper(file, { title: "Reader actions" });
  const second = await service.store.openPaper(other, { title: "Keep this paper" });
  const id = paper.document.id;
  const group = await service.groups.save(null, { name: "Networking verification", paperIds: [id, second.document.id] });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: service.url });
  await page.addInitScript(() => localStorage.setItem("paperbraid-ui-text-size", "175"));
  await page.goto(service.url);
  await page.getByRole("button", { name: "Export BibTeX", exact: true }).click();
  const groupLabel = page.locator(".citation-scope label").filter({ hasText: "Networking verification" });
  await groupLabel.getByRole("checkbox", { name: "Networking verification (2)" }).check();
  assert.ok(await groupLabel.locator("small").evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const boxes = [...range.getClientRects()].filter((rect) => rect.width);
    const name = element.previousElementSibling.getBoundingClientRect();
    return element.textContent === "(2)" && boxes.length > 0 && boxes.every((box) => Math.abs(box.top - boxes[0].top) < 1)
      && boxes[0].top < name.top + parseFloat(getComputedStyle(element.previousElementSibling).fontSize)
      && element.getBoundingClientRect().right <= element.closest("fieldset").getBoundingClientRect().right;
  }));
  await page.getByRole("dialog").screenshot({ path: path.join(output, "bibtex-count.png") });
  await page.getByRole("button", { name: "Close dialog" }).click();
  checks.push("The full (2) count stays on one line in a wrapping folder name at 175% UI size.");

  const queue = await service.groups.save(null, { name: "Reading queue", description: "Seminar", paperIds: [id] });
  const sidebar = page.locator(".library-sidebar");
  const folderActions = (name) => sidebar.getByRole("button", { name: `Folder actions for ${name}`, exact: true });
  const menuItem = (name) => sidebar.getByRole("menuitem", { name, exact: true });
  await sidebar.getByRole("button", { name: /^Networking verification/ }).click();
  const trigger = folderActions(queue.name);
  await trigger.click();
  await page.keyboard.press("ArrowDown");
  assert.ok(await menuItem("Manage papers").evaluate((node) => node === document.activeElement));
  await page.keyboard.press("Escape");
  assert.ok(await trigger.evaluate((node) => node === document.activeElement));
  assert.equal(await sidebar.getByRole("menu").count(), 0);
  await trigger.click();
  await menuItem("Rename folder").click();
  const name = page.getByRole("textbox", { name: "Folder name" });
  assert.ok(await name.evaluate((node) => node.selectionStart === 0 && node.selectionEnd === node.value.length));
  await name.fill("  ");
  assert.ok(await page.getByRole("button", { name: "Save name" }).isDisabled());
  await name.fill("  Workshop  ");
  await name.press("Enter");
  const workshop = folderActions("Workshop");
  await workshop.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("folder"), group.id);
  const renamed = await service.groups.get(queue.id);
  assert.equal(renamed.description, queue.description);
  assert.deepEqual(renamed.paperIds, [id]);
  await workshop.click();
  await menuItem("Use in Codex").click();
  assert.equal(await page.getByLabel("Include", { exact: true }).inputValue(), "folder:" + queue.id);
  await page.keyboard.press("Escape");
  await workshop.click();
  await menuItem("Export BibTeX").click();
  assert.ok(await page.getByRole("checkbox", { name: "Workshop (1)" }).isChecked());
  assert.ok(!await page.getByRole("checkbox", { name: "Networking verification (2)" }).isChecked());
  await page.keyboard.press("Escape");
  await workshop.click();
  await menuItem("Manage papers").click();
  await page.getByRole("dialog").getByRole("checkbox", { name: "Keep this paper" }).check();
  await page.getByRole("button", { name: "Save folder" }).click();
  await sidebar.getByRole("button", { name: "Workshop 2" }).waitFor();
  assert.deepEqual((await service.groups.get(queue.id)).paperIds, [id, second.document.id]);
  checks.push("The sidebar menu renames and manages a different folder, targets its Codex context and BibTeX, and restores focus on Escape.");
  await sidebar.getByRole("button", { name: "Workshop 2" }).click();
  await page.locator(".paper-card").filter({ hasText: "Reader actions" }).click();
  await page.waitForURL(service.url + "/?paper=" + id);
  const firstLayer = page.locator('.pdf-page[data-page="1"] .textLayer');
  const line = firstLayer.locator("span").filter({ hasText: /[A-Za-z][A-Za-z ,.-]{17}/ }).first();
  await line.scrollIntoViewIfNeeded();
  const drag = await line.evaluate((el) => {
    const node = el.firstChild;
    const range = document.createRange();
    range.setStart(node, 1);
    range.setEnd(node, Math.min(node.length - 1, 16));
    const rect = range.getBoundingClientRect();
    return { x1: rect.left + .15, x2: rect.right - .15, y: rect.top + rect.height / 2 };
  });
  await page.mouse.move(drag.x1, drag.y);
  await page.mouse.down();
  await page.mouse.move(drag.x2, drag.y, { steps: 12 });
  await page.mouse.up();
  const draft = page.locator(".draft-card");
  await draft.waitFor();
  const quote = (await draft.locator(".source-quote").innerText()).trim();
  assert.ok(quote.length > 6);
  assert.ok(await page.evaluate(() => !getSelection().isCollapsed && !document.activeElement.matches("input,textarea")));
  await nativeCopy();
  assert.equal(await clipboard(), quote);
  const palette = page.locator('.pdf-page[data-page="1"] .selection-toolbar');
  await palette.getByRole("button", { name: "green highlight" }).click();
  await page.evaluate(() => navigator.clipboard.writeText("clipboard check"));
  await palette.getByRole("button", { name: "Copy selected text" }).click();
  assert.equal(await clipboard(), quote);
  await palette.getByRole("button", { name: "Save highlight" }).click();
  await draft.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  checks.push("A mouse-dragged PDF selection copies with the system shortcut and palette, keeps its color, saves, and deselects on Escape.");

  await page.getByRole("button", { name: "Library sidebar" }).click();
  await workshop.click();
  await menuItem("Delete folder").click();
  const deleteFolder = page.getByRole("dialog", { name: "Delete folder?" });
  assert.match(await deleteFolder.innerText(), /Workshop/);
  await deleteFolder.getByRole("button", { name: "Cancel" }).click();
  await workshop.click();
  await menuItem("Delete folder").click();
  await deleteFolder.getByRole("button", { name: "Delete folder" }).click();
  await workshop.waitFor({ state: "hidden" });
  assert.equal(new URL(page.url()).searchParams.get("paper"), id);
  assert.deepEqual((await service.groups.list()).map((g) => g.id), [group.id]);
  assert.equal((await service.store.read(id)).annotations.length, 1);
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  checks.push("Deleting a folder requires confirmation and keeps the open paper, its highlight and the other folder.");

  const secondLayer = page.locator('.pdf-page[data-page="2"] .textLayer');
  await secondLayer.scrollIntoViewIfNeeded();
  await secondLayer.locator("span").first().waitFor();
  await page.evaluate(() => {
    const lines = (number) => [...document.querySelectorAll('[data-page="' + number + '"] .textLayer span')].map(el => el.firstChild).filter(n => n?.nodeType === Node.TEXT_NODE && n.textContent.trim());
    const start = lines(1).at(-1);
    const end = lines(2)[0];
    getSelection().setBaseAndExtent(end, Math.min(end.length, 12), start, Math.max(0, start.length - 12));
    end.parentElement.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
  });
  await draft.locator(".source-quote").nth(1).waitFor();
  const pieces = (await draft.locator(".source-quote").allInnerTexts()).map((s) => s.trim());
  await nativeCopy();
  assert.equal(await clipboard(), pieces.join("\n\n"));
  const note = page.locator("#annotation-note");
  await note.fill("Select only this word.");
  await note.evaluate((el) => el.setSelectionRange(7, 11));
  await nativeCopy();
  assert.equal(await clipboard(), "only");
  const divider = page.getByRole("separator", { name: "Resize annotations" });
  await divider.press("Home");
  assert.equal(await note.inputValue(), "Select only this word.");
  assert.ok(await draft.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await divider.press("Enter");
  await page.keyboard.press("Escape");
  checks.push("Backward selection across a page break copies both passages and excludes reader controls; copying in the note field uses its own selection.");

  await checkAnnotationWidth();
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.locator(".paper-card").filter({ hasText: "Keep this paper" }).click();
  await page.waitForURL(service.url + "/?paper=" + second.document.id);
  await firstLayer.locator("span").first().waitFor();
  const resume = Promise.withResolvers();
  const target = service.url + "/api/papers/" + id;
  await page.route(target, async (route) => {
    await resume.promise;
    await route.continue();
  }, { times: 1 });
  try {
    await Promise.all([
      page.waitForRequest(target),
      page.getByRole("button", { name: "Close Keep this paper" }).click(),
    ]);
    assert.equal(await page.locator(".library-main").count(), 0, "The library flashed while switching papers");
    assert.ok(await page.locator(".reader-toolbar").isVisible());
    assert.equal(await page.getByRole("tab", { selected: true }).innerText(), "Reader actions");
    assert.equal(new URL(page.url()).searchParams.get("paper"), id);
    const session = await page.evaluate(() => JSON.parse(localStorage.getItem("paperbraid-workspace")));
    assert.equal(session.activeId, id);
    assert.deepEqual(session.tabs.map((tab) => tab.id), [id]);
  } finally {
    resume.resolve();
  }
  await page.waitForFunction(() => document.querySelector('[aria-label="Page number"]')?.value === "2");
  await secondLayer.locator("span").first().waitFor();
  await page.getByRole("button", { name: "Close Reader actions" }).click();
  await page.locator(".library-main").waitFor();
  assert.equal(await page.locator(".paper-tab").count(), 0);
  checks.push("Closing a paper keeps the reader visible while its neighbor loads and returns to Library only after the last tab closes.");

  const trash = page.getByRole("button", { name: "Delete Reader actions", exact: true });
  const [annotation] = (await service.store.read(id)).annotations;
  const oldDraft = "paperbraid-thread-draft:" + annotation.id + ":" + annotation.activeThreadId;
  const currentDraft = "paperbraid-thread-draft:" + id + ":" + annotation.id + ":" + annotation.activeThreadId;
  const otherDraft = "paperbraid-thread-draft:" + second.document.id + ":another:thread";
  await page.evaluate((keys) => keys.forEach((key) => sessionStorage.setItem(key, "test draft")), [oldDraft, currentDraft, otherDraft]);
  await trash.click();
  const confirm = page.getByRole("dialog", { name: "Delete paper?" });
  const permanent = confirm.getByRole("checkbox", { name: /permanently delete/ });
  assert.ok(!(await permanent.isChecked()));
  await permanent.check();
  assert.equal(await confirm.locator("code").innerText(), paper.pdfPath);
  await confirm.screenshot({ path: path.join(output, "delete-permanently.png") });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.ok((await readFile(file)).length > 0);
  await trash.click();
  assert.ok(!(await permanent.isChecked()));
  await permanent.check();
  await confirm.getByRole("button", { name: "Delete permanently", exact: true }).click();
  await trash.waitFor({ state: "hidden" });
  for (const removed of [file, paper.sidecarPath, paper.sidecarPath + ".bak"]) {
    await assert.rejects(readFile(removed), { code: "ENOENT" });
  }
  assert.deepEqual((await service.groups.get(group.id)).paperIds, [second.document.id]);
  assert.ok((await readFile(other)).length > 0);
  assert.deepEqual(await page.evaluate((keys) => keys.map((key) => sessionStorage.getItem(key)), [oldDraft, currentDraft, otherDraft]), [null, null, "test draft"]);
  checks.push("Permanent deletion is opt-in, cancellation leaves files in place, and confirming deletes the displayed PDF and its notes without affecting another paper.");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, checks }, null, 2));
} catch (error) {
  await page.screenshot({ path: path.join(output, "failure.png") }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await service.close();
  await rm(directory, { recursive: true, force: true });
}
