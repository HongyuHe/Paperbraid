import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../server/app.js";
import { createFixture } from "./create-fixture.js";

const directory = await mkdtemp(path.join(os.tmpdir(), "paperbraid-browser-"));
const output = path.resolve("output/playwright");
await mkdir(output, { recursive: true });
const file = await createFixture(path.join(directory, "paper.pdf"));
const pdf = await readFile(file);
const service = await startServer({ home: path.join(directory, "home"), port: 0 });
const group = await service.groups.save(null, { name: "Seminar papers" });
const secondGroup = await service.groups.save(null, { name: "Also reading" });
let cookieReceived = false;
const downloads = new Map();
const source = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const asset = url.pathname;
  if (asset.endsWith(".pdf")) {
    downloads.set(asset, (downloads.get(asset) || 0) + 1);
    const blocked = asset.includes("error") || asset === "/blocked.pdf";
    const finish = () => {
      if (asset === "/paper.pdf") cookieReceived = Boolean(req.headers.cookie?.includes("paper-access=allowed"));
      res.writeHead(200, { "Content-Type": blocked ? "text/html" : "application/pdf" });
      if (blocked) res.end("<html>Sign in</html>");
      else if (asset === "/toolbar.pdf" || asset === "/revision.pdf") res.end(Buffer.concat([pdf, Buffer.from("\n% " + asset + "\n")]));
      else res.end(pdf);
    };
    if (asset.includes("slow")) setTimeout(finish, 2500);
    else finish();
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": "paper-access=allowed; Path=/; SameSite=None; Secure" });
  if (asset === "/listing") return res.end('<title>Publications</title><a href="/paper.pdf">First PDF</a><a href="/other.pdf">Second PDF</a>');
  if (asset === "/no-paper") return res.end("<title>Home</title>");
  const pdfPath = { "/blocked": "/blocked.pdf", "/slow": "/slow.pdf", "/slow-error": "/slow-error.pdf", "/external": "https://cdn.example.org/selected.pdf", "/toolbar": "/toolbar.pdf", "/revision": "/revision.pdf" }[asset] || "/paper.pdf";
  const title = asset === "/toolbar" ? "A Different Paper" : "A Practical Network Paper";
  res.end(`<!doctype html><title>${title}</title><meta name="citation_title" content="${title}"><meta name="citation_author" content="Ada Lovelace"><meta name="citation_publication_date" content="2026/12/10"><meta name="citation_conference_title" content="NSDI"><meta name="citation_pdf_url" content="${pdfPath}"><h1>${title}</h1>`);
});
await new Promise((resolve) => source.listen(0, "127.0.0.1", resolve));
const sourceUrl = `http://localhost:${source.address().port}`;
const context = await chromium.launchPersistentContext(path.join(directory, "chrome"), {
  channel: "chromium", headless: !process.env.HEADED,
  viewport: { width: 1440, height: 1000 },
  args: [`--disable-extensions-except=${path.resolve("extension")}`, `--load-extension=${path.resolve("extension")}`, "--enable-unsafe-extension-debugging"],
});
const errors = [];
context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
const report = [];
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  const restricted = await worker.evaluate(async (base) => {
    const paths = ["/api/connector/token", "/api/library", "/api/connector/groups", "/API/library", "/Api/health"];
    return Promise.all(paths.map(async (path) => ({ path, status: (await fetch(base + path)).status })));
  }, service.url);
  assert.deepEqual(restricted.map((item) => item.status), [403, 403, 401, 403, 403]);
  report.push("Real extension requests without Origin cannot read the pairing key or general APIs; unpaired connector access is denied");
  const sourcePage = await context.newPage();
  await sourcePage.goto(`${sourceUrl}/paper`);
  async function openPopup(site = sourcePage) {
    const target = await worker.evaluate(async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url), site.url());
    assert.ok(target, "The fixture paper must be an actual Chrome tab.");
    const page = await context.newPage();
    await page.addInitScript((tab) => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (options) => options.active ? Promise.resolve([tab]) : query(options);
    }, target);
    await page.goto('chrome-extension://' + extensionId + '/popup.html');
    return page;
  }
  let popup = await openPopup();
  const token = (await (await fetch(service.url + "/api/connector/token")).json()).token;
  await popup.getByLabel("Paperbraid server").fill(service.url);
  await popup.getByLabel("Pairing key").fill("wrong-key");
  await popup.getByRole("button", { name: "Pair extension" }).click();
  await popup.getByRole("status").filter({ hasText: "Pair the extension" }).waitFor();
  assert.equal((await service.store.library()).length, 0);
  await popup.getByLabel("Pairing key").fill(token);
  await popup.getByRole("button", { name: "Pair extension" }).click();
  await popup.getByRole("status").filter({ hasText: "Saved to your library." }).waitFor();
  assert.equal(await popup.getByLabel("PDF URL", { exact: true }).count(), 0);
  assert.equal(await popup.locator("#paper-title").innerText(), "A Practical Network Paper");
  assert.ok(cookieReceived);
  const [entry] = await service.store.library();
  const savedDoc = await service.store.read(entry.id);
  assert.equal(savedDoc.document.bibliography.authors[0].family, "Lovelace");
  assert.equal(savedDoc.document.webSource.url, sourcePage.url());
  assert.equal(savedDoc.document.webSource.pdfUrl, sourceUrl + "/paper.pdf");
  await popup.getByLabel("Save to").selectOption(group.id);
  await popup.getByRole("status").filter({ hasText: "Added to Seminar papers" }).waitFor();
  assert.deepEqual((await service.groups.get(group.id)).paperIds, [entry.id]);
  assert.equal(downloads.get("/paper.pdf"), 1);
  await popup.screenshot({ path: path.join(output, "extension-import.png"), fullPage: true });
  report.push("Opening the action on a paper saves the detected PDF and metadata with browser credentials; filing the paper in a folder does not download it again");

  await popup.close();
  popup = await openPopup();
  await popup.getByRole("status").filter({ hasText: "Already in your library" }).waitFor();
  assert.equal(await popup.getByRole("link", { name: "Open existing" }).getAttribute("href"), service.url + "/?paper=" + entry.id);
  assert.deepEqual(await service.store.read(entry.id), savedDoc);
  await popup.getByRole("button", { name: "Cancel", exact: true }).click();
  await popup.getByText("Import canceled.").waitFor();
  assert.deepEqual(await service.store.read(entry.id), savedDoc);
  await popup.close();
  popup = await openPopup();
  const updateExisting = popup.getByRole("button", { name: "Update existing" });
  await updateExisting.waitFor();
  const downloadsBeforeUpdate = downloads.get("/paper.pdf");
  await updateExisting.click();
  await popup.getByLabel("Save to").waitFor();
  assert.equal(downloads.get("/paper.pdf"), downloadsBeforeUpdate);
  assert.equal(await popup.getByLabel("Save to").inputValue(), group.id);
  await popup.getByLabel("Save to").selectOption(secondGroup.id);
  await popup.getByRole("status").filter({ hasText: "Added to Also reading" }).waitFor();
  assert.equal((await service.store.library()).length, 1);
  assert.deepEqual((await service.groups.get(secondGroup.id)).paperIds, [entry.id]);

  async function onRoute(route) {
    await popup.close();
    await sourcePage.goto(sourceUrl + route);
    popup = await openPopup();
  }
  await onRoute("/no-paper");
  await popup.getByRole("status").filter({ hasText: "No PDF found" }).waitFor();
  await onRoute("/listing");
  await popup.getByRole("status").filter({ hasText: "several PDFs" }).waitFor();
  assert.equal(downloads.get("/other.pdf"), undefined);
  await popup.getByLabel("Paper to save").selectOption(sourceUrl + "/other.pdf");
  await popup.getByRole("button", { name: "Save selected paper" }).click();
  await popup.getByRole("status").filter({ hasText: "Already in your library" }).waitFor();
  assert.equal(downloads.get("/other.pdf"), 1);
  await onRoute("/external");
  await popup.getByRole("button", { name: "Allow access and save" }).waitFor();
  assert.match(await popup.getByRole("status").innerText(), /cdn\.example\.org/);
  await onRoute("/blocked");
  await popup.getByRole("status").filter({ hasText: "instead of a PDF" }).waitFor();
  assert.equal((await service.store.library()).length, 1);
  report.push("Reopening reuses the paper and remembered folder; ambiguous pages offer only their detected PDFs, cross-site access is scoped, and non-papers and login HTML are handled");

  for (const [route, asset, outcome] of [["/slow", "/slow.pdf", "Already in your library"], ["/slow-error", "/slow-error.pdf", "instead of a PDF"]]) {
    await onRoute(route);
    await popup.getByRole("status").filter({ hasText: "Saving paper" }).waitFor();
    for (let attempt = 0; !downloads.has(asset) && attempt < 40; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(downloads.get(asset), 1);
    await popup.close();
    popup = await openPopup();
    await popup.getByRole("status").filter({ hasText: outcome }).waitFor({ timeout: 15000 });
    assert.equal(downloads.get(asset), 1);
    assert.equal(await popup.getByRole("link", { name: "Open existing" }).isVisible(), route === "/slow");
  }
  report.push("Closing the popup leaves the worker saving; reopening during a slow success or failure joins exactly one download");
  const page = await context.newPage();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: service.url });
  await page.goto(service.url);
  await page.getByText("Folders", { exact: true }).waitFor();
  await page.getByTitle("Create folder", { exact: true }).click();
  await page.getByRole("dialog", { name: "Create a folder" }).getByLabel("Folder name").fill("Reading queue");
  await page.getByRole("dialog").getByRole("button", { name: "Create folder" }).click();
  await page.getByRole("button", { name: /^Reading queue/ }).click();
  await page.getByText("No papers in this folder").waitFor();
  assert.ok(new URL(page.url()).searchParams.has("folder"));
  await page.goto(service.url + "/?group=" + group.id);
  await page.getByRole("heading", { name: "Seminar papers", exact: true }).waitFor();
  assert.equal(new URL(page.url()).search, "?folder=" + group.id);
  await page.getByRole("button", { name: "Manage folders for A Practical Network Paper" }).click();
  assert.ok(await page.getByRole("checkbox", { name: "Seminar papers", exact: true }).isChecked());
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Use in Codex" }).click();
  assert.equal(await page.getByLabel("Include", { exact: true }).inputValue(), "folder:" + group.id);
  await page.getByRole("button", { name: "Prepare context" }).click();
  await page.getByText(/Context ready.*1 paper/).waitFor();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: /^All papers/ }).click();
  report.push("Folders support creation, existing bookmarks, paper membership and Codex context.");
  const syncSettings = Promise.withResolvers();
  await page.route("**/api/sync", async (route) => {
    await syncSettings.promise;
    await route.continue();
  }, { times: 1 });
  const loadingSettings = page.waitForRequest((request) => request.url() === service.url + "/api/sync");
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await loadingSettings;
  const syncDialog = page.getByRole("dialog", { name: "Sync with GitHub" });
  const repository = syncDialog.getByLabel("GitHub repository");
  try {
    assert.ok(await repository.isDisabled());
  } finally { syncSettings.resolve(); }
  await repository.fill("example/reading-list");
  assert.equal(await repository.inputValue(), "example/reading-list");
  assert.ok(await syncDialog.getByRole("button", { name: "Preview changes" }).isEnabled());
  await syncDialog.getByRole("button", { name: "Close dialog" }).click();
  report.push("The sync dialog loads saved settings before accepting a new repository.");
  await page.getByRole("checkbox", { name: "Select A Practical Network Paper", exact: true }).check();
  await page.getByRole("button", { name: "Export BibTeX", exact: true }).click();
  await page.getByRole("group", { name: "Folders" }).getByRole("checkbox", { name: "Seminar papers (1)" }).check();
  await page.getByRole("checkbox", { name: "Also reading (1)" }).check();
  await page.getByRole("button", { name: "Generate BibTeX" }).click();
  const bib = page.getByRole("textbox", { name: "BibTeX citations" });
  await bib.waitFor();
  assert.equal((await bib.inputValue()).match(/@inproceedings/g).length, 1);
  await page.getByRole("button", { name: "Copy BibTeX", exact: true }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await bib.inputValue());
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .bib" }).click();
  assert.equal(await readFile(await (await download).path(), "utf8"), await bib.inputValue());
  await page.screenshot({ path: path.join(output, "bibtex-dialog.png"), fullPage: true });
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "List view", exact: true }).click();
  assert.ok(await page.getByRole("checkbox", { name: "Select A Practical Network Paper", exact: true }).isChecked());
  report.push("Library cards/list selection, deduplication across folders, clipboard and downloaded BibTeX match");
  const annotation = await service.store.annotate(entry.id, { kind: "text", note: "Editor test", anchor: { page: 1, rects: [{ x: 0.1, y: 0.1, width: 0.3, height: 0.03 }], quote: { exact: "A packet" } } });
  await page.goto(`${service.url}/?paper=${entry.id}`);
  await page.locator(".annotation-summary").filter({ hasText: "Editor test" }).click();
  await page.getByTitle("Edit original annotation").click();
  const editor = page.getByRole("textbox", { name: "Edit original annotation", exact: true });
  await editor.fill("1. First");
  await editor.press("End");
  await editor.press("Enter");
  assert.equal(await editor.inputValue(), "1. First\n2. ");
  await editor.press("Enter");
  assert.equal(await editor.inputValue(), "1. First\n");
  await editor.fill("alpha");
  await editor.selectText();
  await editor.press(process.platform === "darwin" ? "Meta+b" : "Control+b");
  assert.equal(await editor.inputValue(), "**alpha**");
  await editor.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
  assert.equal(await editor.inputValue(), "alpha");
  const noteEditor = page.locator(".original-note .markdown-editor");
  await editor.fill("Inline $x^2$\n\n$$\n\\frac{a}{b}\n$$");
  await noteEditor.getByRole("button", { name: "Preview Markdown" }).click();
  assert.equal(await noteEditor.locator(".katex").count(), 2);
  assert.equal(await noteEditor.locator(".katex-display").count(), 1);
  await page.screenshot({ path: path.join(output, "markdown-equations.png"), fullPage: true });
  await page.getByRole("button", { name: "Save & restart" }).click();
  await page.waitForFunction(() => !document.querySelector(".original-note textarea"));
  assert.match((await service.store.read(entry.id)).annotations.find((a) => a.id === annotation.id).note, /\\frac/);
  assert.equal((await service.store.pending()).length, 0);
  report.push("Annotation editor: numbered continuation, empty-item exit, bold shortcut, native undo, inline/block LaTeX preview, saved source, no AI invocation");

  const devtools = await context.browser().newBrowserCDPSession();
  const tabTargets = async () => (await devtools.send("Target.getTargets", { filter: [{ type: "tab" }, { exclude: true }] })).targetInfos;
  const originalTargets = new Set((await tabTargets()).map((tab) => tab.targetId));
  const activePaper = await context.newPage();
  await activePaper.goto("http://toolbar.localhost:" + source.address().port + "/toolbar");
  await activePaper.bringToFront();
  const newTargets = (await tabTargets()).filter((tab) => !originalTargets.has(tab.targetId));
  assert.equal(newTargets.length, 1);
  const tabIds = () => worker.evaluate(async () => (await chrome.tabs.query({})).map((tab) => tab.id).sort());
  const tabsBeforeSave = await tabIds();
  await devtools.send("Extensions.triggerAction", { id: extensionId, targetId: newTargets[0].targetId });
  let toolbarPaperId;
  for (let attempt = 0; attempt < 100 && !toolbarPaperId; attempt++) {
    toolbarPaperId = (await service.groups.get(secondGroup.id)).paperIds.find((id) => id !== entry.id);
    if (!toolbarPaperId) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(toolbarPaperId, "The real toolbar action should save the viewed paper without further input");
  const toolbarPaper = (await service.store.read(toolbarPaperId)).document;
  assert.equal(toolbarPaper.webSource.url, activePaper.url());
  assert.equal(toolbarPaper.webSource.pdfUrl, new URL("/toolbar.pdf", activePaper.url()).href);
  assert.equal(downloads.get("/toolbar.pdf"), 1);
  assert.deepEqual(await tabIds(), tabsBeforeSave);
  await devtools.detach();
  report.push("A native Chrome toolbar action on a host without permanent access captures the viewed paper and files its PDF in the remembered folder, with no new tab or second click");
  await onRoute("/revision");
  await popup.getByRole("status").filter({ hasText: "Possible duplicate" }).waitFor();
  assert.equal((await service.store.library()).length, 2);
  assert.equal((await service.groups.get(secondGroup.id)).paperIds.length, 2);
  await popup.getByRole("button", { name: "Import anyway" }).click();
  await popup.getByRole("status").filter({ hasText: "Saved to your library" }).waitFor();
  assert.equal(downloads.get("/revision.pdf"), 1);
  assert.equal((await service.store.library()).length, 3);
  assert.equal((await service.groups.get(secondGroup.id)).paperIds.length, 3);
  report.push("Duplicate warnings let users cancel, open or update an existing PDF, and explicitly save a different edition with the same title.");
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, "verification.json"), JSON.stringify({ passed: true, checks: report }, null, 2));
  console.log(JSON.stringify({ passed: true, checks: report }, null, 2));
} catch (error) {
  const pages = context.pages();
  for (let i = 0; i < pages.length; i++) {
    await pages[i].screenshot({ path: path.join(output, `failure-${i}.png`) }).catch(() => {});
    console.error(pages[i].url(), (await pages[i].locator("body").innerText().catch(() => "")).slice(-3000));
  }
  throw error;
} finally {
  await context.close();
  await service.close();
  await new Promise((resolve) => source.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
