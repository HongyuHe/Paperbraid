import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startServer } from "../server/app.js";
import { GitHubRepository } from "../server/github.js";
import { loadPaper } from "../server/pdf.js";

const source = process.argv[2];
if (!source) {
  console.error("Usage: npm run docs:screenshots -- /path/to/netnomos.pdf");
  process.exit(1);
}
const paperTitle = "Making Logic a First-Class Citizen in Generative ML for Networking";
const publication = "https://www.usenix.org/conference/nsdi26/presentation/he";
const repository = "example/paper-library";
const figureNote = "Figure 2 · NetNomos rule enforcement";
const question = "What does the solver do while the language model generates a token?";
const quotation = "The solver determines which values the rules still allow.";
const root = fileURLToPath(new URL("../", import.meta.url));
const directory = await mkdtemp(path.join(["darwin", "linux"].includes(process.platform) ? "/tmp" : os.tmpdir(), "paperbraid-demo-"));
const zotero = path.join(directory, "Zotero");
const images = path.join(directory, "images");

async function prepareZotero() {
  const folder = path.join(zotero, "storage", "NETNOMOS");
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, "NetNomos.pdf");
  await copyFile(path.resolve(source), file);
  const paper = await loadPaper(file);
  const caption = (part) => /^Figure 2\s*:/i.test(part.text) && /Rule Filtering/i.test(part.text);
  const figure = paper.pages.find((page) => page.paragraphs.some(caption));
  const titlePage = paper.pages.find((page) => page.text.includes(paperTitle) && page.text.includes("Abstract"));
  if (!figure || !titlePage) throw new Error("Use the NetNomos paper with the three-stage overview in Figure 2.");
  const captionTop = figure.paragraphs.find(caption).rect.y;
  const viewport = (await paper.pdf.getPage(figure.number)).getViewport({ scale: 1 });
  const lower = viewport.convertToPdfPoint(0.086 * viewport.width, (captionTop - 0.008) * viewport.height);
  const upper = viewport.convertToPdfPoint(0.914 * viewport.width, (captionTop - 0.298) * viewport.height);
  const position = { pageIndex: figure.number - 1, rects: [[...lower, ...upper]] };

  const db = new DatabaseSync(path.join(zotero, "zotero.sqlite"));
  try {
    db.exec(`
      CREATE TABLE libraries(libraryID INTEGER, type TEXT);
      CREATE TABLE groups(libraryID INTEGER, groupID INTEGER, name TEXT);
      CREATE TABLE items(itemID INTEGER, key TEXT, libraryID INTEGER, itemTypeID INTEGER);
      CREATE TABLE itemTypes(itemTypeID INTEGER, typeName TEXT);
      CREATE TABLE itemAttachments(itemID INTEGER, parentItemID INTEGER, path TEXT, contentType TEXT);
      CREATE TABLE itemAnnotations(itemID INTEGER, parentItemID INTEGER, type INTEGER, authorName TEXT, text TEXT, comment TEXT, color TEXT, pageLabel TEXT, sortIndex TEXT, position TEXT);
      CREATE TABLE deletedItems(itemID INTEGER);
      CREATE TABLE fields(fieldID INTEGER, fieldName TEXT);
      CREATE TABLE itemDataValues(valueID INTEGER, value TEXT);
      CREATE TABLE itemData(itemID INTEGER, fieldID INTEGER, valueID INTEGER);
      CREATE TABLE creators(creatorID INTEGER, firstName TEXT, lastName TEXT);
      CREATE TABLE itemCreators(itemID INTEGER, creatorID INTEGER, orderIndex INTEGER);
      INSERT INTO libraries VALUES (1, 'user');
      INSERT INTO itemTypes VALUES (1,'conferencePaper'),(2,'attachment'),(3,'annotation');
      INSERT INTO items VALUES (1,'NSDI2026',1,1),(2,'NETNOMOS',1,2),(3,'OVERVIEW',1,3);
      INSERT INTO itemAttachments VALUES (2,1,'storage:NetNomos.pdf','application/pdf');
      INSERT INTO creators VALUES (1,'Hongyu','Hè'),(2,'Minhao','Jin'),(3,'Maria','Apostolaki');
      INSERT INTO itemCreators VALUES (1,1,0),(1,2,1),(1,3,2);
    `);
    const metadata = { title: paperTitle, date: "2026", proceedingsTitle: "23rd USENIX Symposium on Networked Systems Design and Implementation (NSDI 26)", pages: "801–824", publisher: "USENIX Association", url: publication };
    Object.entries(metadata).forEach(([field, value], index) => {
      db.prepare("INSERT INTO fields VALUES (?,?)").run(index, field);
      db.prepare("INSERT INTO itemDataValues VALUES (?,?)").run(index, value);
      db.prepare("INSERT INTO itemData VALUES (1,?,?)").run(index, index);
    });
    db.prepare("INSERT INTO itemAnnotations VALUES (3,2,3,'Seminar notes','',?,'#5fb236',?,'00001',?)")
      .run(figureNote, String(figure.number), JSON.stringify(position));
  } finally { db.close(); }
  return { figure: figure.number, titlePage: titlePage.number };
}

async function setTheme(page, theme) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Theme", { exact: true }).selectOption(theme);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.locator(`html[data-theme="${theme}"]`).waitFor();
}

const capture = (target, name, options = {}) => target.screenshot({
  path: path.join(images, name + ".png"), animations: "disabled", ...options,
});

async function chromeImporterScreen(service, paperId) {
  const group = await service.groups.save(null, { name: "Reading queue" });
  const pdf = await readFile(source);
  const publisher = createServer((req, res) => {
    if (req.url === "/NetNomos.pdf") {
      res.writeHead(200, { "Content-Type": "application/pdf" }).end(pdf);
    } else if (req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
        `<!doctype html><title>${paperTitle}</title><meta name="citation_title" content="${paperTitle}"><a href="/NetNomos.pdf">Download PDF</a>`);
    } else {
      res.writeHead(404).end();
    }
  });
  let context;
  try {
    await new Promise((resolve, reject) => publisher.once("error", reject).listen(0, "127.0.0.1", resolve));
    const extension = path.join(root, "extension");
    context = await chromium.launchPersistentContext(path.join(directory, "chrome-profile"), {
      channel: "chromium", colorScheme: "dark", deviceScaleFactor: 2,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const paperTab = await context.newPage();
    await paperTab.goto(`http://127.0.0.1:${publisher.address().port}/`);
    const popup = await context.newPage();
    await paperTab.bringToFront();
    await popup.goto(new URL("popup.html", worker.url()).href);
    const { token } = await (await fetch(service.url + "/api/connector/token")).json();
    await popup.getByLabel("Paperbraid server").fill(service.url);
    await popup.getByLabel("Pairing key").fill(token);
    await popup.getByRole("button", { name: "Pair extension" }).click();
    await popup.getByRole("button", { name: "Update existing" }).click();
    await popup.getByLabel("Save to").selectOption(group.id);
    await popup.getByRole("status").filter({ hasText: "Added to Reading queue." }).waitFor();
    assert.deepEqual((await service.groups.get(group.id)).paperIds, [paperId]);
    assert.equal(await popup.locator("#settings").evaluate((element) => element.open), false);
    await capture(popup.locator("body"), "chrome-importer-dark");
  } finally {
    await context?.close();
    if (publisher.listening) await new Promise((resolve) => publisher.close(resolve));
  }
}

async function importPaper(page, service) {
  await page.getByRole("main").getByRole("button", { name: /Import from Zotero/ }).click();
  const dialog = page.getByRole("dialog", { name: "Import from Zotero" });
  await dialog.getByLabel("Read from").selectOption("local");
  await dialog.getByText("Reading Zotero metadata and attachments directly.").waitFor();
  await dialog.getByLabel("Search Zotero").fill("NetNomos");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  const result = dialog.getByRole("button", { name: new RegExp(paperTitle) });
  await result.waitFor();
  await capture(dialog, "zotero-dark");
  await result.click();
  await dialog.getByRole("button", { name: /NetNomos.pdf.*Open PDF/ }).click();
  await page.getByText(/Zotero: 1 annotation imported/).waitFor();
  const [entry] = await service.store.library();
  const doc = await service.store.read(entry.id);
  assert.equal(doc.annotations[0].note, figureNote);
  assert.equal(doc.document.bibliography.title, paperTitle);
  await service.store.renamePaper(entry.id, "NetNomos");
  await service.groups.save(null, { name: "NSDI 2026", description: "Papers from the conference", paperIds: [entry.id] });
  await service.groups.save(null, { name: "Neuro-symbolic networking", paperIds: [entry.id] });
  const req = await service.store.ask(entry.id, doc.annotations[0].id, { text: question, provider: "manual" });
  await service.store.reply(entry.id, req.id,
    `${quotation} NetNomos uses those values to mask out invalid next tokens. The language model chooses among the remaining tokens.`);
  return entry.id;
}

async function libraryScreens(page) {
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: /^NSDI 2026/ }).click();
  await page.getByRole("button", { name: "List view" }).click();
  await page.locator(".paper-list-item").waitFor();
  const list = await page.locator(".paper-list").boundingBox();
  await capture(page, "library-dark", { clip: { x: 0, y: 0, width: page.viewportSize().width, height: Math.ceil(list.y + list.height + 40) } });

  await page.getByRole("button", { name: "Export BibTeX", exact: true }).click();
  const bib = page.getByRole("dialog", { name: "Export BibTeX" });
  await bib.getByRole("button", { name: "Generate BibTeX" }).click();
  const text = bib.getByLabel("BibTeX citations");
  await text.waitFor();
  const citation = await text.inputValue();
  for (const term of ["@inproceedings", "Apostolaki", "Jin", "Hè", paperTitle]) assert.ok(citation.includes(term));
  const field = await text.boundingBox();
  const extra = await text.evaluate((node) => Math.max(0, node.scrollHeight - node.clientHeight));
  if (extra) {
    await page.mouse.move(field.x + field.width - 5, field.y + field.height - 5);
    await page.mouse.down();
    await page.mouse.move(field.x + field.width - 5, field.y + field.height + extra + 18, { steps: 6 });
    await page.mouse.up();
  }
  await capture(bib, "bibtex-dark");
  await bib.getByRole("button", { name: "Close dialog" }).click();

  await page.getByRole("button", { name: "Sync", exact: true }).click();
  const sync = page.getByRole("dialog", { name: "Sync with GitHub" });
  await sync.getByLabel("GitHub repository").fill(repository);
  await sync.getByRole("button", { name: "Preview changes" }).click();
  await sync.getByRole("checkbox", { name: /I approve creating a commit/ }).waitFor();
  assert.equal(await sync.locator("tbody tr").count(), 3);
  await capture(sync, "sync-dark");
  await sync.getByRole("button", { name: "Close dialog" }).click();
}

async function readerScreens(page, url, paper, pages) {
  await page.setViewportSize({ width: 1536, height: 1040 });
  await page.goto(`${url}/?paper=${paper}&page=${pages.figure}`);
  await page.getByRole("button", { name: "Use in Codex", exact: true }).click();
  const contextDialog = page.getByRole("dialog", { name: "Add context to Codex" });
  await contextDialog.getByLabel("Include").selectOption({ label: "This paper · NetNomos" });
  await capture(contextDialog, "agent-context-dark");
  await contextDialog.getByRole("button", { name: "Prepare context" }).click();
  await contextDialog.getByRole("button", { name: "Copy context prompt" }).waitFor();
  await contextDialog.getByRole("button", { name: "Close dialog" }).click();
  await page.locator(".annotation-summary").filter({ hasText: figureNote }).click();
  const sheet = page.locator(`[data-page="${pages.figure}"]`);
  await sheet.locator("canvas:not(.unrendered)").waitFor();
  const answer = page.locator("[data-response-message]").filter({ hasText: quotation });
  await answer.waitFor();
  await sheet.evaluate((element) => {
    const reader = element.closest(".reader-scroll");
    reader.scrollTop += element.getBoundingClientRect().top - reader.getBoundingClientRect().top + 0.045 * element.clientHeight;
  });
  await page.evaluate(() => document.fonts.ready);
  await capture(page, "reader-dark");

  await page.setViewportSize({ width: 1536, height: 700 });
  await answer.evaluate((node) => node.scrollIntoView({ block: "start", behavior: "instant" }));
  await answer.evaluate((element, text) => {
    const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const start = nodes.currentNode.textContent.indexOf(text);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(nodes.currentNode, start);
      range.setEnd(nodes.currentNode, start + text.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    throw new Error("Demo quotation missing from the reply.");
  }, quotation);
  await page.getByRole("button", { name: "Reply to selection", exact: true }).click();
  const reply = page.getByRole("dialog", { name: "Reply to selected response", exact: true });
  await reply.getByRole("textbox", { name: "Reply to selected text" }).fill("How does NetNomos apply a rule about numbers when the model generates one digit at a time?");
  const popup = await reply.boundingBox();
  const message = await page.locator(".conversation .message").filter({ hasText: quotation }).boundingBox();
  const x = Math.max(0, Math.floor(Math.min(popup.x, message.x)) - 6);
  const y = Math.max(0, Math.floor(Math.min(popup.y, message.y)) - 6);
  const right = Math.min(page.viewportSize().width, Math.ceil(Math.max(popup.x + popup.width, message.x + message.width)) + 6);
  const bottom = Math.min(page.viewportSize().height, Math.ceil(Math.max(popup.y + popup.height, message.y + message.height)) + 6);
  await capture(page, "reply-dark", { clip: { x, y, width: right - x, height: bottom - y } });

  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await setTheme(page, "light");
  await page.setViewportSize({ width: 1536, height: 1040 });
  await page.goto(`${url}/?paper=${paper}&page=${pages.titlePage}`);
  await page.locator(`[data-page="${pages.titlePage}"] canvas:not(.unrendered)`).waitFor();
  await page.getByRole("button", { name: /All annotations/ }).click();
  await page.locator(".annotation-summary").filter({ hasText: figureNote }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await capture(page, "reader-light");
}

let service, browser;
try {
  await mkdir(images);
  const pages = await prepareZotero();
  const home = path.join(directory, "library");
  const remote = path.join(directory, "paper-library.git");
  execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", remote]);
  const transport = new GitHubRepository({ repository }, { home, remote });
  process.env.PAPERBRAID_ZOTERO_DIR = zotero;
  service = await startServer({ home, port: 0, zoteroOptions: { directory: zotero, userHome: directory }, syncOptions: { transport } });
  browser = await chromium.launch({ channel: "chromium" });
  const page = await browser.newPage({ viewport: { width: 1380, height: 1160 }, deviceScaleFactor: 1.5 });
  await page.goto(service.url);
  await setTheme(page, "dark");
  const paper = await importPaper(page, service);
  await libraryScreens(page);
  await readerScreens(page, service.url, paper, pages);
  await chromeImporterScreen(service, paper);
  const output = path.join(root, "docs", "images");
  await mkdir(output, { recursive: true });
  for (const name of await readdir(images)) await copyFile(path.join(images, name), path.join(output, name));
  console.log("Saved eight dark-theme NetNomos demos and one light-theme reader view.");
} finally {
  await browser?.close();
  await service?.close();
  await rm(directory, { recursive: true, force: true });
}
