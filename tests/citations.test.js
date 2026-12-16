import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Citations, bibtexEntry, bibVerbatim, zoteroBibliography } from "../server/citations.js";
import { detectPaper } from "../extension/detect.js";
import { rm, writeFile } from "node:fs/promises";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { setup } from "./helpers.js";

test("BibTeX preserves Unicode, name order, capitalization and escapes syntax", () => {
  const bib = bibtexEntry({ title: "C++ & {SDN}: 50%_#", authors: [{ given: "Hongyu", family: "Hè" }, { literal: "Research & Development" }], year: "2026", type: "inproceedings", pages: "10–20", doi: "10.1/a_b" }, "12345678-0000-0000-0000-000000000000");
  assert.match(bib, /^@inproceedings\{He2026C12345678/);
  assert.ok(bib.includes("title = {{C++ \\& \\{SDN\\}: 50\\%\\_\\#}}"));
  assert.ok(bib.includes("author = {Hè, Hongyu and {Research \\& Development}}"));
  assert.ok(bib.includes("pages = {10--20}"));
  assert.ok(bib.includes("doi = {10.1/a_b}"));
});

test("URL and DOI fields preserve literal links while neutralizing BibTeX delimiters", () => {
  const url = "https://example.org/a_b?foo=1&bar=2#sect";
  assert.ok(bibtexEntry({ title: "Links", doi: "10.1145/a_b", url }, "id").includes(`url = {${url}}`));
  assert.equal(bibVerbatim("https://example.org/{x}\\input{evil}\n"), "https://example.org/%7Bx%7D%5Cinput%7Bevil%7D%0A");
});

test("authoritative metadata replaces direct-PDF fallback fields but keeps user-edited titles", async (t) => {
  const f = await setup(t);
  const bibliography = { ...detectPaper("https://author.example/short.pdf").bibliography, doi: "10.1/paper" };
  await f.store.mutate(f.paperId, (doc) => { doc.document.bibliography = bibliography; });
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async () => new Response(JSON.stringify({ message: { title: ["Actual scholarly title"], type: "journal-article", author: [{ given: "Ada", family: "Lovelace" }], published: { "date-parts": [[2026]] }, "container-title": ["Journal"], DOI: "10.1/paper" } })) });
  const result = await citations.export({ paperIds: [f.paperId] });
  assert.match(result.bibtex, /^@article/);
  assert.match(result.bibtex, /Actual scholarly title/);
  assert.deepEqual(result.warnings, []);
  await f.store.mutate(f.paperId, (doc) => { doc.document.bibliography.title = "My chosen citation title"; doc.document.bibliography.titleSource = "user"; });
  assert.match((await citations.export({ paperIds: [f.paperId] })).bibtex, /My chosen citation title/);
});

test("Zotero metadata maps conference citations and excludes editors", () => {
  const b = zoteroBibliography({ itemType: "conferencePaper", title: "Networks", date: "2026-03-01", proceedingsTitle: "NSDI", DOI: "10.1/test", creators: [{ firstName: "A", lastName: "Author", creatorType: "author" }, { name: "Editors", creatorType: "editor" }] });
  assert.equal(b.year, "2026");
  assert.equal(b.publicationDate, "2026-03-01");
  assert.equal(b.type, "inproceedings");
  assert.equal(b.booktitle, "NSDI");
  assert.equal(b.authors.length, 1);
});

test("group and individual citation scopes deduplicate with stable keys and preserve annotations", async (t) => {
  const f = await setup(t);
  const g = await f.groups.save(null, { name: "Seminar papers", paperIds: [f.paperId] });
  await f.store.mutate(f.paperId, (doc) => { doc.document.bibliography = { title: "Original citation title", authors: [{ family: "Hè", given: "Hongyu" }], year: "2026", type: "article", journal: "Journal" }; });
  await f.store.renamePaper(f.paperId, "My reading title");
  const before = await f.store.read(f.paperId);
  const citations = new Citations(f.store, f.groups, { fetchMetadata: () => { throw Error("No network expected"); } });
  const result = await citations.export({ paperIds: [f.paperId, f.paperId], groupIds: [g.id] });
  assert.equal(result.count, 1);
  assert.deepEqual(result.warnings, []);
  assert.match(result.bibtex, /Original citation title/);
  assert.equal((await citations.export({ groupIds: [g.id] })).bibtex, result.bibtex);
  assert.deepEqual(await f.store.read(f.paperId), before);
  await assert.rejects(citations.export({}), /Select between/);
  await assert.rejects(citations.export({ paperIds: ["not-an-id"] }));
  await assert.rejects(citations.export({ groupIds: [randomUUID()] }), /Folder not found/);
});

test("legacy Zotero papers use structured local metadata and warn for missing fields", async (t) => {
  const f = await setup(t);
  await f.store.mutate(f.paperId, (doc) => { doc.document.zotero = { attachmentKey: "ABCD1234", parentKey: "PARENT01", library: "users/0" }; });
  const citations = new Citations(f.store, f.groups, { local: { inventory: async () => ({ records: [{ key: "ABCD1234", library: "users/0", bibliography: { title: "", year: "2026", authors: [] } }] }) }, fetchMetadata: () => { throw Error("offline"); } });
  const result = await citations.export({ paperIds: [f.paperId] });
  assert.match(result.bibtex, /year = \{2026\}/);
  assert.ok(result.bibtex.includes(f.doc.document.title));
  assert.match(result.warnings[0], /missing authors/);
});

test("offline PDFs still export title-only citations with explicit warnings", async (t) => {
  const f = await setup(t);
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async () => { throw Error("offline"); } });
  const result = await citations.export({ paperIds: [f.paperId] });
  assert.equal(result.count, 1);
  assert.match(result.warnings[0], /missing authors, year, publication type, and venue/);
  assert.doesNotMatch(result.bibtex, /author =|year =/);
});

test("unresolved type and venue are enriched even when title, authors and year are present", async (t) => {
  const f = await setup(t);
  const bibliography = { title: "Known title", titleSource: "metadata", authors: [{ family: "Author" }], year: "2026", type: "misc", typeSource: "fallback", doi: "10.1/paper" };
  await f.store.mutate(f.paperId, (doc) => { doc.document.bibliography = bibliography; });
  let calls = 0;
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async () => {
    calls++;
    return new Response(JSON.stringify({ message: { title: ["Publisher title"], type: "proceedings-article", "container-title": ["A conference"], published: { "date-parts": [[2026]] } } }));
  } });
  const result = await citations.export({ paperIds: [f.paperId] });
  assert.equal(calls, 1);
  assert.match(result.bibtex, /^@inproceedings/);
  assert.match(result.bibtex, /Known title/);
  assert.match(result.bibtex, /booktitle = \{A conference\}/);
  assert.deepEqual(result.warnings, []);
  const offline = new Citations(f.store, f.groups, { fetchMetadata: async () => { throw Error("Offline"); } });
  assert.equal((await offline.export({ paperIds: [f.paperId] })).bibtex, result.bibtex);
  await f.store.mutate(f.paperId, (doc) => { doc.document.bibliography = bibliography; });
  assert.match((await offline.export({ paperIds: [f.paperId] })).warnings[0], /publication type/);
  await f.store.mutate(f.paperId, (doc) => { doc.document.bibliography.type = "article"; doc.document.bibliography.typeSource = "metadata"; });
  assert.match((await offline.export({ paperIds: [f.paperId] })).warnings[0], /journal/);
});

test("saved DOI enrichment and group export do not require the local PDF", async (t) => {
  const f = await setup(t);
  await f.store.mutate(f.paperId, (doc) => { doc.document.bibliography = { title: "Saved title", authors: [{ family: "Author" }], year: "2026", doi: "10.1/saved", type: "misc", typeSource: "fallback" }; });
  const group = await f.groups.save(null, { name: "Seminar papers", paperIds: [f.paperId] });
  await rm(f.file);
  let calls = 0;
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async () => {
    calls++;
    return new Response(JSON.stringify({ message: { title: ["Saved title"], type: "proceedings-article", "container-title": ["Conference"] } }));
  } });
  const result = await citations.export({ groupIds: [group.id] });
  assert.equal(calls, 1);
  assert.equal(result.count, 1);
  assert.match(result.bibtex, /^@inproceedings/);
  assert.deepEqual(result.warnings, []);
});

test("missing PDFs and sidecars retain exportable library metadata with warnings", async (t) => {
  const f = await setup(t);
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async () => { throw Error("No lookup expected"); } });
  await rm(f.file);
  let result = await citations.export({ paperIds: [f.paperId] });
  assert.equal(result.count, 1);
  assert.ok(result.bibtex.includes(f.doc.document.title));
  assert.ok(result.warnings.some((warning) => /PDF is unavailable/.test(warning)));
  await rm((await f.store.entry(f.paperId)).sidecarPath);
  result = await citations.export({ paperIds: [f.paperId] });
  assert.equal(result.count, 1);
  assert.ok(result.warnings.some((warning) => /sidecar is unavailable/.test(warning)));
});

async function doiPdf(title, doi) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage();
  page.drawText(title, { x: 30, y: 700, size: 20, font });
  page.drawText(doi, { x: 30, y: 650, size: 12, font });
  return pdf.save();
}

test("a changed PDF never supplies another paper's DOI or citation metadata", async (t) => {
  const f = await setup(t);
  await writeFile(f.file, await doiPdf("Another work", "10.1234/other-paper"));
  let calls = 0;
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async () => { calls++; throw Error("Must not query a changed source"); } });
  const result = await citations.export({ paperIds: [f.paperId] });
  assert.equal(calls, 0);
  assert.ok(result.bibtex.includes(f.doc.document.title));
  assert.doesNotMatch(result.bibtex, /Another work|other-paper/);
  assert.ok(result.warnings.some((warning) => /unavailable or changed/.test(warning)));
});

test("DOIs extracted from PDF text must resolve to the paper's title", async (t) => {
  const f = await setup(t);
  const file = f.file.replace("paper.pdf", "doi.pdf");
  await writeFile(file, await doiPdf("The original work", "10.1234/cited-paper"));
  const paper = await f.store.openPaper(file);
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async () => new Response(JSON.stringify({ message: { title: ["An unrelated referenced work"], type: "journal-article", author: [{ family: "Wrong" }], published: { "date-parts": [[2026]] }, "container-title": ["Journal"] } })) });
  const result = await citations.export({ paperIds: [paper.document.id] });
  assert.match(result.bibtex, /The original work/);
  assert.doesNotMatch(result.bibtex, /Wrong|An unrelated/);
  assert.ok(result.warnings.some((warning) => /different title/.test(warning)));
  citations.fetchMetadata = async () => new Response(JSON.stringify({ message: { title: ["The original work"], type: "journal-article", author: [{ family: "Correct" }], published: { "date-parts": [[2026]] }, "container-title": ["Journal"] } }));
  const matched = await citations.export({ paperIds: [paper.document.id] });
  assert.match(matched.bibtex, /Correct/);
  assert.deepEqual(matched.warnings, []);
});

test("a sidecar belonging to another paper cannot supply the selected paper's citation", async (t) => {
  const f = await setup(t);
  const doc = await f.store.read(f.paperId);
  doc.document.id = randomUUID();
  doc.document.bibliography = { title: "Another paper's metadata", authors: [{ family: "Wrong" }], year: "2026" };
  await writeFile((await f.store.entry(f.paperId)).sidecarPath, JSON.stringify(doc));
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async () => { throw Error("No network expected"); } });
  const result = await citations.export({ paperIds: [f.paperId] });
  assert.ok(result.bibtex.includes(f.doc.document.title));
  assert.doesNotMatch(result.bibtex, /Another paper|Wrong/);
  assert.ok(result.warnings.some((warning) => /sidecar is unavailable/.test(warning)));
  const replacement = await doiPdf("Another paper", "10.1234/other");
  await writeFile(f.file, replacement);
  doc.document.sha256 = (await import("node:crypto")).createHash("sha256").update(replacement).digest("hex");
  await writeFile((await f.store.entry(f.paperId)).sidecarPath, JSON.stringify(doc));
  let calls = 0;
  citations.fetchMetadata = async () => { calls++; throw Error("Unverifiable paper must not supply metadata"); };
  await citations.export({ paperIds: [f.paperId] });
  assert.equal(calls, 0);
});
