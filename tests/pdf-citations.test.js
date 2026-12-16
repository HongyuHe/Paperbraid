import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { Citations } from "../server/citations.js";
import { startServer } from "../server/app.js";
import { detectPaper } from "../extension/detect.js";
import { setup, textAnnotation } from "./helpers.js";

const title = "Testing Algorithms for Network Performance Analysis";
const doi = "10.1145/1234567.1234568";
const conference = "Annual Workshop on Networks (AWN '26)";

async function makePdf({ acm = false, xmp = false, author } = {}) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  pdf.setTitle(acm ? "submission.pdf" : title);
  if (author) pdf.setAuthor(author);
  pdf.setCreationDate(new Date("2022-01-01"));
  page.drawText(title, { x: 55, y: 710, font, size: 18 });
  if (acm) {
    const lines = [
      "ACM Reference Format:",
      "Ava Chen, Sam Jones, and Ada Lovelace. 2026. Testing Algorithms",
      "for Network Perfor-",
      "mance Analysis. In Annual Workshop on Net-",
      "works (AWN '26), November 16-17, 2026, Salt Lake City, UT, USA.",
      "ACM, New York, NY, USA, 9 pages. https://doi.org/10.1145/1234567.",
      "1234568",
      "ACM ISBN 979-8-4007-3029-0/2026/11",
    ];
    lines.forEach((line, i) => page.drawText(line, { x: 45, y: 215 - 11 * i, font, size: 9 }));
  }
  if (xmp) {
    const xml = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:prism="http://prismstandard.org/namespaces/basic/3.0/">' +
      '<dc:creator><rdf:Seq><rdf:li>Ada Lovelace</rdf:li><rdf:li>Grace Hopper</rdf:li></rdf:Seq></dc:creator>' +
      '<prism:publicationName>Journal of Algorithms</prism:publicationName><prism:publicationDate>2025-08-31</prism:publicationDate>' +
      '<prism:volume>7</prism:volume><prism:number>3</prism:number><prism:startingPage>11</prism:startingPage>' +
      '<prism:endingPage>25</prism:endingPage><prism:doi>10.1234/algorithms</prism:doi></rdf:Description></rdf:RDF></x:xmpmeta>';
    const stream = pdf.context.stream(xml, { Type: PDFName.of("Metadata"), Subtype: PDFName.of("XML") });
    pdf.catalog.set(PDFName.of("Metadata"), pdf.context.register(stream));
  }
  return pdf.save();
}

async function importPaper(f, options) {
  const file = path.join(f.directory, "submission.pdf");
  await writeFile(file, await makePdf(options));
  return f.store.openPaper(file);
}

test("a direct Chrome PDF import saves its printed ACM reference, including wrapped titles and DOIs", async (t) => {
  const f = await setup(t);
  const service = await startServer({ home: f.store.home, port: 0 });
  t.after(() => service.close());
  const { token } = await (await fetch(service.url + "/api/connector/token")).json();
  const url = "https://example.org/submission.pdf";
  const form = new FormData();
  form.append("pdf", new Blob([await makePdf({ acm: true })]), "submission.pdf");
  form.append("metadata", JSON.stringify({ sourceUrl: url, pdfUrl: url, bibliography: detectPaper(url).bibliography }));
  const response = await fetch(service.url + "/api/connector/import", {
    method: "POST", headers: { Authorization: "Bearer " + token }, body: form,
  });
  assert.equal(response.status, 201);
  const { paperId } = await response.json();
  const { document } = await f.store.read(paperId);
  assert.equal(document.title, title);
  assert.equal(document.bibliography.booktitle, conference);
  assert.equal(document.bibliography.doi, doi);
  assert.equal(document.bibliography.isbn, "979-8-4007-3029-0");
  assert.equal(document.bibliography.year, "2026");
  assert.deepEqual(document.bibliography.authors.map((a) => a.family), ["Chen", "Jones", "Lovelace"]);
  const result = await new Citations(f.store, f.groups).export({ paperIds: [paperId], online: false });
  assert.match(result.bibtex, /^@inproceedings\{Chen2026/);
  assert.match(result.bibtex, /author = \{Chen, Ava and Jones, Sam and Lovelace, Ada\}/);
  assert.deepEqual(result.warnings, []);
});

test("local imports store XMP authors, journal, pages, DOI and publication date before export", async (t) => {
  const f = await setup(t);
  const paper = await importPaper(f, { xmp: true });
  const meta = (await f.store.read(paper.document.id)).document.bibliography;
  assert.equal(meta.type, "article");
  assert.equal(meta.journal, "Journal of Algorithms");
  assert.equal(meta.pages, "11--25");
  assert.equal(meta.doi, "10.1234/algorithms");
  assert.equal(meta.year, "2025");
  assert.deepEqual(meta.authors.map((a) => a.family), ["Lovelace", "Hopper"]);
  assert.equal((await f.store.librarySummaries()).find((p) => p.id === paper.document.id).publicationDate, "2025-08-31");
});

test("export repairs old filename citations once, keeps edits and discussions and works offline thereafter", async (t) => {
  const f = await setup(t);
  const paper = await importPaper(f, { acm: true });
  const id = paper.document.id;
  await f.store.annotate(id, { ...textAnnotation, submit: true });
  await f.store.reply(id, (await f.store.pending(id))[0].id, "Stored response");
  await f.store.renamePaper(id, "Short name");
  await f.store.mutate(id, (doc) => { doc.document.bibliography = detectPaper("https://example.org/final123.pdf").bibliography; });
  const before = await f.store.read(id);
  let calls = 0;
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async () => { calls++; throw Error("offline"); } });
  const first = await citations.export({ paperIds: [id] });
  const saved = await f.store.read(id);
  assert.equal(saved.document.title, "Short name");
  assert.equal(saved.document.bibliography.title, title);
  assert.equal(saved.document.bibliography.booktitle, conference);
  assert.deepEqual(saved.requests, before.requests);
  assert.deepEqual(saved.annotations, before.annotations);
  assert.equal(saved.revision, before.revision + 1);
  await rm(paper.pdfPath);
  assert.deepEqual(await citations.export({ paperIds: [id] }), first);
  assert.equal((await f.store.read(id)).revision, saved.revision);
  assert.equal(calls, 0);
});

test("title lookup checks subtitle and author, skips conflicting results and caches the verified publication", async (t) => {
  const f = await setup(t);
  const { document: { id } } = await importPaper(f, { author: "Ada Lovelace" });
  const urls = [];
  const record = { type: "proceedings-article", title: ["Testing Algorithms"], subtitle: ["for Network Performance Analysis"],
    DOI: "10.1234/testing", author: [{ family: "Lovelace" }], published: { "date-parts": [[2024]] }, "container-title": ["Test Conference"] };
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async (url) => {
    urls.push(url);
    return Response.json({ message: { items: [
      { ...record, DOI: "10.1234/wrong", author: [{ family: "Different" }] },
      { ...record, DOI: "10.1234/other", subtitle: ["elsewhere"] }, record,
    ] } });
  } });
  const offline = await citations.export({ paperIds: [id], online: false });
  assert.equal(urls.length, 0);
  assert.match(offline.bibtex, /Lovelace, Ada/);
  assert.doesNotMatch(offline.bibtex, /year =/);
  const result = await citations.export({ paperIds: [id] });
  assert.equal(new URL(urls[0]).searchParams.get("query.bibliographic"), title);
  assert.equal(urls.length, 1);
  assert.match(result.bibtex, /booktitle = \{Test Conference\}/);
  assert.match(result.bibtex, /10.1234\/testing/);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(await citations.export({ paperIds: [id] }), result);
  assert.equal(urls.length, 1);
});

test("ambiguous search results and unavailable indexes leave a reviewable citation without invented metadata", async (t) => {
  const f = await setup(t);
  const paper = await importPaper(f);
  const record = { type: "journal-article", title: [title], author: [{ family: "Uncertain" }], "container-title": ["Unknown venue"] };
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async (url) =>
    url.includes("crossref") ? Response.json({ message: { items: [
      { ...record, DOI: "10.1234/one" }, { ...record, DOI: "10.1234/two" },
    ] } }) : new Response("Offline", { status: 503 }) });
  const before = await readFile(paper.sidecarPath);
  const result = await citations.export({ paperIds: [paper.document.id] });
  assert.doesNotMatch(result.bibtex, /Unknown venue|Uncertain|10.1234|2022/);
  assert.ok(result.warnings.length);
  assert.equal(result.searches[0].title, title);
  assert.deepEqual(await readFile(paper.sidecarPath), before);
});

test("DBLP supplies a missing conference and orders authors by signature when Crossref has no match", async (t) => {
  const f = await setup(t);
  const paper = await importPaper(f);
  const binding = (name, order) => Object.fromEntries(Object.entries({
    name, order, count: "2", id: "https://dblp.org/rec/conf/example/Test26",
    title: title + ".", type: "https://dblp.org/rdf/schema#Inproceedings",
    year: "2026", venue: "Example Conference", pages: "7-12",
  }).map(([k, value]) => [k, { value }]));
  const urls = [];
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async (url) => {
    urls.push(new URL(url).hostname);
    if (url.includes("crossref")) return Response.json({ message: { items: [] } });
    return Response.json({ results: { bindings: [binding("Grace Hopper", "2"), binding("Ada Lovelace", "1")] } });
  } });
  const result = await citations.export({ paperIds: [paper.document.id] });
  assert.deepEqual(urls, ["api.crossref.org", "sparql.dblp.org"]);
  assert.match(result.bibtex, /^@inproceedings/);
  assert.match(result.bibtex, /Lovelace, Ada and Hopper, Grace/);
  assert.match(result.bibtex, /booktitle = \{Example Conference\}/);
  assert.match(result.bibtex, /pages = \{7--12\}/);
  assert.deepEqual(result.warnings, []);
});

test("OpenAlex resolves publication metadata after other indexes fail, without citing a repository as a journal", async (t) => {
  const f = await setup(t);
  const paper = await importPaper(f);
  const work = { title, publication_year: 2026, authorships: [{ author: { display_name: "Ada Lovelace" } }] };
  const citations = new Citations(f.store, f.groups, { fetchMetadata: async (url) => {
    if (!url.includes("openalex")) return new Response("busy", { status: 429 });
    return Response.json({ results: [
      { ...work, primary_location: { source: { type: "repository", display_name: "arXiv" } } },
      { ...work, primary_location: { source: { type: "journal", display_name: "Algorithms" } },
        doi: "https://doi.org/10.1234/example", biblio: { volume: "2", first_page: "12", last_page: "19" } },
    ] });
  } });
  const result = await citations.export({ paperIds: [paper.document.id] });
  assert.match(result.bibtex, /^@article/);
  assert.match(result.bibtex, /journal = \{Algorithms\}/);
  assert.match(result.bibtex, /pages = \{12--19\}/);
  assert.match(result.bibtex, /doi = \{10.1234\/example\}/);
  assert.doesNotMatch(result.bibtex, /arXiv/);
  assert.deepEqual(result.warnings, []);
});
