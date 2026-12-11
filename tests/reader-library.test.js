import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readableText, selectionText } from "../shared/selection-text.js";
import { annotationColor } from "../shared/colors.js";
import { paperMatchesQuery } from "../shared/library-search.js";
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
