import test from "node:test";
import assert from "node:assert/strict";
import { readFile, rename } from "node:fs/promises";
import { readableText, selectionText } from "../shared/selection-text.js";
import { annotationColor } from "../shared/colors.js";
import { paperMatchesQuery } from "../shared/library-search.js";
import { sortPapers } from "../shared/library-sort.js";
import { paperLocationHref, readPaperLink } from "../shared/paper-links.js";
import { requestPacket, exportMarkdown } from "../server/context.js";
import { startServer } from "../server/app.js";
import { Store } from "../server/store.js";
import { setup, textAnnotation } from "./helpers.js";

test("selected PDF text joins wrapped words and preserves ordinary compound hyphens", () => {
  assert.equal(readableText("Elastispec enables opera-\ntors to audit vendor\ndocuments"), "Elastispec enables operators to audit vendor documents");
  assert.equal(readableText("opera- tors", "operators audit configurations"), "operators");
  assert.equal(readableText("opera\u00ad\ntors"), "operators");
  assert.equal(readableText("vendor-specific and end-to-end policies"), "vendor-specific and end-to-end policies");
  assert.equal(readableText("vendor-\nspecific policies", "vendor-specific policies"), "vendor-specific policies");
  assert.equal(readableText("client- and server-side checks"), "client- and server-side checks");
  assert.equal(readableText("x -\ny = -2 and 50-60%"), "x - y = -2 and 50-60%");
  const part = { anchor: { quote: { exact: "opera-\ntors" } }, context: { paragraph: "operators" } };
  assert.equal(selectionText(part), "operators");
  assert.equal(part.anchor.quote.exact, "opera-\ntors");
});

test("agent context and Markdown export use readable selections while exact anchors and Markdown notes persist", async (t) => {
  const { store, paperId } = await setup(t);
  const exact = "A packet follows a sequence of for-\nwarding decisions.";
  const note = "**Forwarding** and *safety*\n\n- Check the path\n- Check the destination\n\n`next_hop`";
  const a = await store.annotate(paperId, {
    ...textAnnotation,
    anchor: { ...textAnnotation.anchor, quote: { exact } },
    note,
    submit: true,
  });
  const doc = await store.read(paperId);
  const packet = await requestPacket(store, paperId, doc.requests[0].id);
  const figure = packet.locationLinks.find((link) => link.label === "Figure 1");
  assert.ok(figure);
  const target = readPaperLink(figure.href, "http://127.0.0.1:4320");
  assert.equal(target.paperId, paperId);
  assert.equal(target.position.page, 2);
  assert.ok(target.position.y > 0);
  assert.ok(packet.prompt.includes(figure.href));
  assert.equal(packet.parts[0].anchor.quote.exact, exact);
  assert.equal(packet.parts[0].anchor.quote.text, "A packet follows a sequence of forwarding decisions.");
  assert.match(packet.prompt, /Annotated content:\nA packet follows a sequence of forwarding decisions\./);
  assert.equal(a.note, note);
  assert.deepEqual(a.anchor.rects, textAnnotation.anchor.rects);
  const exported = exportMarkdown(doc);
  assert.match(exported, /^> A packet follows a sequence of forwarding decisions\.$/m);
  assert.ok(exported.includes(note));
  assert.equal((await store.read(paperId)).annotations[0].anchor.quote.exact, exact);
});

test("paper links carry a page and optional position, and external PDF links stay external", () => {
  const origin = "http://127.0.0.1:4320";
  const href = paperLocationHref("test-paper", { page: 3, y: 0.45284, x: 0.25 });
  assert.deepEqual(readPaperLink(href, origin), {
    paperId: "test-paper",
    position: { page: 3, y: 0.4528, x: 0.25 },
  });
  assert.deepEqual(readPaperLink("/?paper=test-paper&page=1", origin)?.position, {
    page: 1, y: 0, x: 0.5,
  });
  assert.equal(readPaperLink("/?paper=test-paper&page=0", origin), null);
  assert.equal(readPaperLink(`https://example.test${href}`, origin), null);
});

test("annotation colors group legacy and Zotero swatches with their named colors", () => {
  for (const value of ["red", "pink", "#ff6666", "#e53935", "#FF6666"])
    assert.equal(annotationColor(value).key, "red");
  assert.equal(annotationColor("#ffd400").key, "yellow");
  assert.equal(annotationColor("#5fb236").key, "green");
  assert.equal(annotationColor("#a28ae5").key, "purple");
  assert.equal(annotationColor("#e56eee").key, "magenta");
  assert.equal(annotationColor("#123456").label, "Custom #123456");
});

test("library search matches title, filename, and only the paper's own group names", () => {
  const paper = { id: "one", title: "Elastispec: Enterprise Firewall Management", pdfPath: "/papers/Wen-2026.pdf" };
  const groups = [{ name: "Network verification", paperIds: ["one"] }, { name: "Databases", paperIds: ["two"] }];
  assert.equal(paperMatchesQuery(paper, "FIREWALL elastispec", groups), true);
  assert.equal(paperMatchesQuery(paper, "wen 2026", groups), true);
  assert.equal(paperMatchesQuery(paper, "verification", groups), true);
  assert.equal(paperMatchesQuery(paper, "databases", groups), false);
  assert.equal(paperMatchesQuery(paper, "   ", groups), true);
});

test("library sorting handles natural titles, partial dates, missing dates and page counts", () => {
  const papers = [
    { title: "Paper 10", publicationDate: "2026-08", pageCount: 8 },
    { title: "Paper 1", publicationDate: null, pageCount: 2 },
    { title: "Paper 2", publicationDate: "2026", pageCount: 12 },
    { title: "Paper 3", publicationDate: "2026-08", pageCount: 8 },
  ];
  const order = (sort) => sortPapers(papers, sort).map((paper) => paper.title);
  assert.deepEqual(order("title:asc"), ["Paper 1", "Paper 2", "Paper 3", "Paper 10"]);
  assert.deepEqual(order("title:desc"), ["Paper 10", "Paper 3", "Paper 2", "Paper 1"]);
  assert.deepEqual(order("publicationDate:asc"), ["Paper 2", "Paper 3", "Paper 10", "Paper 1"]);
  assert.deepEqual(order("publicationDate:desc"), ["Paper 3", "Paper 10", "Paper 2", "Paper 1"]);
  assert.deepEqual(order("pageCount:desc"), ["Paper 2", "Paper 3", "Paper 10", "Paper 1"]);
  assert.equal(papers[0].title, "Paper 10");
});

test("library dates come from sidecars and stay accurate after reimport or a missing sidecar", async (t) => {
  const { store, file, paperId, doc } = await setup(t);
  await store.mutate(paperId, (current) => {
    current.document.bibliography = { title: current.document.title, year: "2026" };
  });
  const service = await startServer({ home: store.home, port: 0 });
  t.after(() => service.close());
  async function dates() {
    const response = await fetch(`${service.url}/api/library`);
    assert.equal(response.status, 200);
    const { papers } = await response.json();
    const { addedAt, publicationDate } = papers.find((paper) => paper.id === paperId);
    return { addedAt, publicationDate };
  }
  assert.deepEqual(await dates(), { addedAt: doc.createdAt, publicationDate: "2026" });
  await store.openPaper(file, { bibliography: { year: "2026", publicationDate: "2026-02-00 February 2026" } });
  assert.deepEqual(await dates(), { addedAt: doc.createdAt, publicationDate: "2026-02" });
  await store.mutate(paperId, (current) => {
    current.document.bibliography.publicationDate = "2026-02-28";
  });
  assert.deepEqual(await dates(), { addedAt: doc.createdAt, publicationDate: "2026-02-28" });
  await rename(doc.sidecarPath, `${doc.sidecarPath}.moved`);
  assert.deepEqual(await dates(), { addedAt: null, publicationDate: null });
});

test("renaming a paper persists through reopening and Zotero re-import without changing the PDF, notes, or groups", async (t) => {
  const { store, groups, paperId, file } = await setup(t);
  const original = await readFile(file);
  const note = await store.annotate(paperId, textAnnotation);
  const group = await groups.save(null, { name: "Reading", paperIds: [paperId] });
  const service = await startServer({ home: store.home, port: 0 });
  t.after(() => service.close());
  const response = await fetch(`${service.url}/api/papers/${paperId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "  My readable paper title  " }),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).title, "My readable paper title");
  const reopenedStore = await new Store({ home: store.home }).init();
  const reopened = await reopenedStore.openPaper(file, {
    title: "Old Zotero title",
    zotero: { library: "users/0", attachmentKey: "TEST0001" },
  });
  assert.equal(reopened.document.title, "My readable paper title");
  assert.equal((await reopenedStore.entry(paperId)).title, "My readable paper title");
  assert.equal(reopened.annotations[0].note, note.note);
  assert.deepEqual((await groups.list()).find((g) => g.id === group.id).paperIds, [paperId]);
  assert.deepEqual(await readFile(file), original);
  const invalid = await fetch(`${service.url}/api/papers/${paperId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: " " }),
  });
  assert.equal(invalid.status, 400);
  assert.equal((await store.entry(paperId)).title, "My readable paper title");
});
