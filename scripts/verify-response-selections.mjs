import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../server/app.js";
import { createFixture } from "./create-fixture.js";
import { responseText } from "../server/response-selections.js";
import { requestPacket } from "../server/context.js";

const directory = await mkdtemp(path.join(os.tmpdir(), "paperbraid-response-browser-"));
const output = path.resolve("output/playwright/response-selections");
await mkdir(output, { recursive: true });
let modelCalls = 0;
const service = await startServer({ home: path.join(directory, "home"), port: 0, agentOptions: { spawnProcess: () => { modelCalls++; throw Error("No model should be invoked by this test"); } } });
const browser = await chromium.launch({ channel: "chromium", headless: !process.env.HEADED });
const page = await browser.newPage({ viewport: { width: 1480, height: 1100 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const checks = [];
try {
  const file = await createFixture(path.join(directory, "paper.pdf"));
  const paper = await service.store.openPaper(file);
  const paperId = paper.document.id;
  let annotation = await service.store.annotate(paperId, { kind: "text", note: "Response selection test", submit: true, anchor: { page: 1, rects: [{ x: .1, y: .25, width: .5, height: .04 }], quote: { exact: "A packet follows" } } });
  const [first] = await service.store.pending(paperId);
  const { locationLinks, pageLinkTemplate } = await requestPacket(service.store, paperId, first.id);
  const linkTo = (label) => locationLinks.find((link) => link.label === label).href;
  const firstAnswer = "The controller **installs rules** in the flow table.\n\nEach rule has a matching condition and an action. The packet follows the matching action.\n\n" +
    `See [Figure 1](${linkTo("Figure 1")}), [the formula](${linkTo("Equation 1")}), [§2](${linkTo("2 A path model")}), and [page 3](${pageLinkTemplate.replace("PAGE", "3")}).`;
  await service.store.reply(paperId, first.id, firstAnswer);
  const second = await service.store.ask(paperId, annotation.id, { text: "Show a formula and a table." });
  const secondAnswer = "A model uses $x^2 + y^2$ as an example.\n\nThe second response uses **formatted text**, `inline_code`, and [a link](https://example.org).\n\n1. First item\n2. Second item\n\n| Name | Value |\n| --- | --- |\n| A | 1 |\n\n```text\ncode_with_underscores\n```\n\nA &amp; B. <custom>literal HTML</custom>\n\n$$\n\\frac{a}{b}\n$$\n\n![Diagram](https://example.org/diagram.png)";
  await service.store.reply(paperId, second.id, secondAnswer);
  const open = async () => {
    await page.goto(`${service.url}/?paper=${paperId}`);
    await page.locator(".annotation-summary").filter({ hasText: "Response selection test" }).click();
  };
  const body = (id) => page.locator(`[data-response-message="${id}"]`);
  async function select(id, needle, mode = "text") {
    const element = body(id);
    await element.scrollIntoViewIfNeeded();
    await element.evaluate((root, { needle, mode }) => {
      const range = document.createRange();
      if (mode === "all") range.selectNodeContents(root);
      else if (mode === "math") range.selectNodeContents(root.querySelector(".katex-html"));
      else {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let text = "";
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (node.parentElement.closest(".katex-mathml")) continue;
          nodes.push({ node, start: text.length, end: text.length + node.length });
          text += node.data;
        }
        const start = text.indexOf(needle);
        if (start < 0) throw Error(`Text missing: ${needle}`);
        const end = start + needle.length;
        const from = nodes.find((node) => node.end > start);
        const to = nodes.find((node) => node.end >= end);
        range.setStart(from.node, start - from.start);
        range.setEnd(to.node, end - to.start);
      }
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    }, { needle, mode });
    await page.getByRole("dialog", { name: "Response selection actions", exact: true }).waitFor();
  }
  const drafts = page.locator(".reply-composer .response-quote");
  const popup = page.getByRole("dialog", { name: "Reply to selected response", exact: true });
  const sourceQuestionCount = (await service.store.read(paperId)).requests.length;
  await open();
  const reference = (name) => body(first.messageId).getByRole("link", { name, exact: true });
  const flash = page.locator(".reference-flash");
  const index = await (await page.request.get(`${service.url}/api/papers/${paperId}/index`)).json();
  async function checkFlash(number, rect) {
    const marker = page.locator(`.pdf-page[data-page="${number}"] .reference-flash`);
    await marker.waitFor({ timeout: 5000 });
    assert.equal(await flash.count(), 1);
    const bounds = await marker.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const sheet = element.closest(".pdf-page").getBoundingClientRect();
      const viewport = element.closest(".reader-scroll").getBoundingClientRect();
      return {
        visible: box.top >= viewport.top && box.top < viewport.bottom && box.right > viewport.left && box.left < viewport.right,
        x: (box.x - sheet.x) / sheet.width, y: (box.y - sheet.y) / sheet.height,
        width: box.width / sheet.width, height: box.height / sheet.height,
      };
    });
    assert.ok(bounds.visible);
    for (const key of ["x", "y", "width", "height"]) assert.ok(Math.abs(bounds[key] - rect[key]) < .001, key);
  }
  const figure = index.references.targets.find((target) => target.label === "Figure 1");
  await reference("Figure 1").click();
  await checkFlash(2, figure.rect);
  const firstFlash = await flash.elementHandle();
  await reference("Figure 1").click();
  await checkFlash(2, figure.rect);
  assert.equal(await firstFlash.evaluate((element) => element.isConnected), false);
  await reference("the formula").click();
  await checkFlash(2, index.references.targets.find((target) => target.label === "Equation 1").rect);
  await flash.waitFor({ state: "detached", timeout: 3500 });
  await page.getByTitle("Zoom in", { exact: true }).click();
  assert.equal(await flash.count(), 0);
  await reference("§2").click();
  await checkFlash(1, index.pages[0].items.find((item) => item.text === "2 A path model").rect);
  await page.getByTitle("Next page", { exact: true }).click();
  assert.equal(await flash.count(), 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await reference("page 3").click();
  await checkFlash(3, { x: 0, y: 0, width: 1, height: 1 });
  assert.equal(await flash.evaluate((element) => getComputedStyle(element).opacity), "1");
  await flash.waitFor({ state: "detached", timeout: 3500 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByTitle("Fit to width", { exact: true }).click();
  assert.equal((await service.store.read(paperId)).annotations.length, 1);
  checks.push("Agent links flash the figure, equation, heading or page after navigation, restart on repeat clicks and clear on timeout or ordinary navigation, including with reduced motion");
  await page.locator("#followup").fill("Keep this unsent question.");
  await select(first.messageId, "controller installs rules");
  await page.getByRole("button", { name: "Reply to selection", exact: true }).click();
  await popup.getByRole("textbox", { name: "Reply to selected text" }).fill("Why does the controller install them?");
  await popup.getByRole("textbox", { name: "Reply to selected text" }).evaluate((input) => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true, bubbles: true })));
  assert.equal((await service.store.read(paperId)).requests.length, sourceQuestionCount);
  await page.waitForFunction(() => [...document.querySelectorAll(".response-selection-popover button")].some((button) => button.textContent.includes("Send reply") && !button.disabled));
  assert.equal(await page.evaluate(() => CSS.highlights.get("paperbraid-response-selection").size > 0), true);
  await page.screenshot({ path: path.join(output, "reply-popup.png") });
  await popup.getByRole("button", { name: "Close selection reply" }).click();
  await page.getByRole("button", { name: "Resume reply to selection" }).click();
  assert.equal(await popup.getByRole("textbox", { name: "Reply to selected text" }).inputValue(), "Why does the controller install them?");
  await open();
  await page.getByRole("button", { name: "Resume reply to selection" }).click();
  assert.equal(await popup.getByRole("textbox", { name: "Reply to selected text" }).inputValue(), "Why does the controller install them?");
  assert.equal((await service.store.read(paperId)).requests.length, sourceQuestionCount);
  await popup.getByRole("button", { name: "Send reply", exact: true }).click();
  await page.locator(".conversation .message.user").filter({ hasText: "Why does the controller install them?" }).waitFor();
  const [direct] = await service.store.pending(paperId);
  assert.equal(direct.responseSelections[0].text, "controller installs rules");
  assert.equal(direct.responseSelections[0].messageId, first.messageId);
  assert.equal(await page.locator("#followup").inputValue(), "Keep this unsent question.");
  await service.store.reply(paperId, direct.id, "It installs the selected forwarding rules.");
  await body(direct.messageId).waitFor();
  checks.push("Reply popup preserves selected formatted text, highlights it while typing, saves an unsent draft across reload, and submits separately without clearing the main question");

  await body(first.messageId).scrollIntoViewIfNeeded();
  const mouseBounds = await body(first.messageId).evaluate((element) => {
    const node = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, "The controller".length);
    const rect = range.getBoundingClientRect();
    return { left: rect.left, right: rect.right, y: rect.top + rect.height / 2 };
  });
  await page.mouse.move(mouseBounds.left + .2, mouseBounds.y);
  await page.mouse.down();
  await page.mouse.move(mouseBounds.right - .2, mouseBounds.y, { steps: 10 });
  await page.mouse.up();
  await page.getByRole("dialog", { name: "Response selection actions", exact: true }).waitFor();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: service.url });
  await page.keyboard.press("ControlOrMeta+c");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "The controller");
  await page.getByRole("dialog", { name: "Response selection actions" }).getByRole("button", { name: "Copy selected text" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "The controller");
  await page.getByRole("button", { name: "Add to question", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".reply-composer .response-quote").length === 1);
  assert.equal(await drafts.first().locator("blockquote").innerText(), "The controller");
  await page.getByRole("button", { name: "Remove response selection 1", exact: true }).click();
  checks.push("Actual mouse dragging selects response text and opens the selection popup");

  await select(first.messageId, "matching condition and an action");
  await page.getByRole("button", { name: "Add to question", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".reply-composer .response-quote").length === 1);
  await select(second.messageId, "", "math");
  await page.getByRole("button", { name: "Add to question", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".reply-composer .response-quote").length === 2);
  assert.equal(await drafts.nth(1).locator("blockquote").innerText(), "$x^2 + y^2$");
  await select(first.messageId, "matching condition and an action");
  await page.getByRole("button", { name: "Add to question", exact: true }).click();
  assert.equal(await drafts.count(), 2);
  const firstComment = page.getByRole("textbox", { name: "Comment on response selection 1", exact: true });
  await firstComment.fill("Explain how matching works.");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await firstComment.inputValue(), "Explain how matching works.");
  assert.ok(await firstComment.evaluate((input) => document.activeElement === input));
  await page.getByRole("textbox", { name: "Comment on response selection 2", exact: true }).fill("Explain the formula.");
  await page.locator("#followup").fill("How do these passages relate?");
  await page.screenshot({ path: path.join(output, "collected-quotes.png") });
  await open();
  assert.equal(await drafts.count(), 2);
  assert.equal(await firstComment.inputValue(), "Explain how matching works.");
  assert.equal(await page.locator("#followup").inputValue(), "How do these passages relate?");
  await page.locator(".reply-composer").getByRole("button", { name: "Ask agent", exact: true }).click();
  await page.locator(".conversation .message.user").filter({ hasText: "How do these passages relate?" }).waitFor();
  const [batch] = await service.store.pending(paperId);
  assert.equal(batch.responseSelections.length, 2);
  const packet = await requestPacket(service.store, paperId, batch.id);
  assert.match(packet.prompt, /Explain how matching works/);
  assert.match(packet.prompt, /Explain the formula/);
  assert.equal(await drafts.count(), 0);
  checks.push("Multiple quotes from different replies, including LaTeX, attach to the next question with independent comments; duplicates deduplicate; drafts survive reload; submitted agent packet carries both contexts");

  await select(second.messageId, "The second response uses formatted text");
  await page.getByRole("button", { name: "Add to question", exact: true }).click();
  await page.locator("#followup").fill("Keep this for the next turn.");
  assert.ok(await page.locator(".reply-composer").getByRole("button", { name: "Ask agent", exact: true }).isDisabled());
  await service.store.reply(paperId, batch.id, "An answer to both selected passages.");
  await body(batch.messageId).waitFor();
  await page.getByRole("textbox", { name: "Comment on response selection 1", exact: true }).fill("Reply to just this selection.");
  await page.locator(".reply-composer").getByRole("button", { name: "Reply to this selection", exact: true }).click();
  await page.locator(".conversation .message.user").filter({ hasText: "Reply to just this selection." }).waitFor();
  const [individual] = await service.store.pending(paperId);
  assert.equal(individual.responseSelections.length, 1);
  assert.equal(await page.locator("#followup").inputValue(), "Keep this for the next turn.");
  await service.store.reply(paperId, individual.id, "An individual answer.");
  await body(individual.messageId).waitFor();
  checks.push("Collecting quotes while an answer is pending does not submit them; each collected selection can be sent individually while preserving the overall unsent question");

  await select(second.messageId, "", "all");
  await page.getByRole("button", { name: "Add to question", exact: true }).click();
  assert.equal(await drafts.first().locator("blockquote").textContent(), responseText(secondAnswer).trim());
  await page.getByRole("button", { name: "Remove response selection 1", exact: true }).click();
  assert.equal(await drafts.count(), 0);
  await select(first.messageId, "controller installs rules");
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog", { name: "Response selection actions", exact: true }).count(), 0);
  assert.equal(await page.locator(".thread-view").count(), 1);
  await select(first.messageId, "controller installs rules");
  await page.locator(".original-note .eyebrow").click();
  assert.equal(await page.getByRole("dialog", { name: "Response selection actions", exact: true }).count(), 0);
  const sentQuote = page.locator(`[data-message-id="${direct.userMessageId}"]`).getByRole("button", { name: "Show original response for selection 1" });
  await sentQuote.click();
  assert.ok(await page.evaluate(() => CSS.highlights.get("paperbraid-response-selection").size > 0));
  checks.push("Selection across rich Markdown, lists, tables, code, HTML text and math matches the server projection; removable quotes, Escape, outside click and source navigation work");

  await service.store.removeQuestion(paperId, first.id);
  await page.waitForFunction((id) => !document.querySelector(`[data-response-message="${id}"]`), first.messageId);
  await sentQuote.click();
  await page.getByRole("alert").filter({ hasText: "original response was removed" }).waitFor();
  assert.equal(await page.locator(`[data-message-id="${direct.userMessageId}"] .response-quote blockquote`).innerText(), "controller installs rules");
  await open();
  assert.equal(await page.locator(`[data-message-id="${batch.userMessageId}"] .response-quote`).count(), 2);
  checks.push("Submitted quotes persist after reload and deletion of their original response, with an actionable source-navigation message");

  await page.goto(service.url);
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Theme", { exact: true }).selectOption("dark");
  await page.getByRole("slider", { name: "UI text size" }).fill("175");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await open();
  await select(second.messageId, "The second response uses formatted text");
  await page.getByRole("button", { name: "Reply to selection", exact: true }).click();
  await popup.getByRole("textbox", { name: "Reply to selected text" }).fill("A draft in dark mode.");
  await page.waitForFunction(() => [...document.querySelectorAll(".response-selection-popover button")].some((button) => button.textContent.includes("Send reply") && !button.disabled));
  const popupBounds = await popup.boundingBox();
  assert.ok(popupBounds.x >= 0 && popupBounds.y >= 0 && popupBounds.x + popupBounds.width <= 1480 && popupBounds.y + popupBounds.height <= 1101);
  assert.equal(await popup.evaluate((element) => getComputedStyle(element).color), "rgb(255, 255, 255)");
  assert.equal(await popup.evaluate((element) => getComputedStyle(element).fontSize), "19.25px");
  await page.screenshot({ path: path.join(output, "reply-popup-dark-large.png"), animations: "disabled" });
  const contrast = await popup.getByRole("button", { name: "Send reply", exact: true }).evaluate((button) => {
    const style = getComputedStyle(button);
    const context = document.createElement("canvas").getContext("2d");
    function luminance(color) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((value) => value / 255).map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
      return .2126 * r + .7152 * g + .0722 * b;
    }
    const values = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => a - b);
    return (values[1] + .05) / (values[0] + .05);
  });
  assert.ok(contrast >= 4.5, `The Send reply button has a contrast ratio of ${contrast}`);
  await popup.getByRole("button", { name: "Close selection reply" }).click();
  await page.getByRole("button", { name: "Discard selection reply draft" }).click();
  checks.push("The popup stays within the viewport in dark mode at 175% text size with high-contrast text");

  const oldThread = annotation.activeThreadId;
  annotation = await service.store.updateAnnotation(paperId, annotation.id, { note: "Response selection test · revised", restart: true });
  await page.getByRole("combobox", { name: "Thread history" }).selectOption(oldThread);
  await select(second.messageId, "A model uses");
  await page.getByRole("button", { name: "Add to question", exact: true }).click();
  assert.equal(await page.getByRole("combobox", { name: "Thread history" }).inputValue(), annotation.activeThreadId);
  await page.locator("#followup").fill("Revisit this archived answer.");
  await page.locator(".reply-composer").getByRole("button", { name: "Ask agent", exact: true }).click();
  await page.locator(".message.user").filter({ hasText: "Revisit this archived answer." }).waitFor();
  const [archived] = await service.store.pending(paperId);
  assert.equal(archived.threadId, annotation.activeThreadId);
  assert.equal(archived.responseSelections[0].threadId, oldThread);
  assert.equal(archived.responseSelections[0].text, "A model uses");
  await service.store.reply(paperId, archived.id, "An answer using the archived quote.");
  checks.push("An archived response can be quoted into the current thread with its source identity preserved");
  assert.equal(modelCalls, 0);
  assert.deepEqual(errors, []);
  const report = { passed: true, checks, modelCalls, browserErrors: errors };
  await writeFile(path.join(output, "verification.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => {});
  console.error((await page.locator("body").innerText().catch(() => "")).slice(-6000));
  throw error;
} finally {
  await browser.close();
  await service.close();
  await rm(directory, { recursive: true, force: true });
}
