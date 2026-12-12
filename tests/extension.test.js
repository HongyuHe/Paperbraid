import test from "node:test";
import assert from "node:assert/strict";
import { detectPaper, safeWebUrl, serverUrl } from "../extension/detect.js";
import { fetchPdf } from "../extension/transfer.js";

test("arXiv new and legacy IDs, metadata and links survive detection", () => {
  for (const id of ["2401.12345v2", "cs/0601001"]) {
    const paper = detectPaper(`https://arxiv.org/abs/${id}`, { meta: [{ name: "citation_title", content: "A paper" }, { name: "citation_author", content: "Ada van Rossum" }, { name: "citation_date", content: "2026/01/02" }] });
    assert.equal(paper.pdfUrl, `https://arxiv.org/pdf/${id}`);
    assert.equal(paper.bibliography.eprint, id);
    assert.equal(paper.bibliography.year, "2026");
    assert.equal(paper.bibliography.publicationDate, "2026/01/02");
    assert.equal(paper.bibliography.authors[0].family, "van Rossum");
  }
  assert.equal(detectPaper("https://arxiv.org/pdf/2401.12345.pdf").bibliography.eprint, "2401.12345");
});

test("ACM DOI pages, publisher PDF metadata and author PDFs are detected", () => {
  assert.equal(detectPaper("https://dl.acm.org/doi/abs/10.1145/123.456").pdfUrl, "https://dl.acm.org/doi/pdf/10.1145/123.456");
  const paper = detectPaper("https://author.example/research", { meta: [{ name: "citation_pdf_url", content: "/paper.pdf?download=1" }, { name: "citation_doi", content: "https://doi.org/10.1/abc" }], links: [{ href: "/wrong.pdf", text: "PDF" }] });
  assert.equal(paper.pdfUrl, "https://author.example/paper.pdf?download=1");
  assert.equal(paper.bibliography.doi, "10.1/abc");
  assert.equal(detectPaper("https://author.example/paper.PDF?x=1").pdfUrl, "https://author.example/paper.PDF?x=1");
});

test("unsupported schemes, credential URLs and nonlocal connector addresses are rejected", () => {
  for (const url of ["file:///secret.pdf", "javascript:alert(1)", "https://user:pass@example.org/a.pdf"]) assert.equal(safeWebUrl(url), "");
  assert.throws(() => detectPaper("chrome://settings"));
  for (const url of ["http://attacker.example", "https://localhost:4317", "http://localhost:4317/api", "http://localhost:4317/?redirect=evil"]) assert.throws(() => serverUrl(url));
  assert.equal(serverUrl("http://127.0.0.1:4317"), "http://127.0.0.1:4317");
});

test("one-click saving distinguishes the document from an index of unrelated PDFs", () => {
  const index = "https://author.example/publications";
  const links = [{ href: "one.pdf" }, { href: "./one.pdf#page=3" }, { href: "two.pdf" }];
  const papers = detectPaper(index, { links });
  assert.equal(papers.pdfUrl, "");
  assert.deepEqual(papers.candidates, ["https://author.example/one.pdf", "https://author.example/two.pdf"]);
  assert.equal(detectPaper(index, { links: links.slice(0, 2) }).pdfUrl, papers.candidates[0]);
  assert.equal(detectPaper(index, { links, meta: [{ name: "citation_pdf_url", content: "/main.pdf" }] }).pdfUrl, "https://author.example/main.pdf");
  assert.equal(detectPaper(index, { contentType: "application/pdf" }).pdfUrl, index);
  assert.equal(detectPaper(index, {}).pdfUrl, "");
});

test("PDF fetching uses browser credentials and rejects HTML, HTTP errors and oversized streams", async () => {
  let options;
  const pdf = await fetchPdf("https://example.org/paper", { fetcher: async (url, opts) => { options = opts; return new Response("%PDF-1.7\nhello"); } });
  assert.equal(options.credentials, "include");
  assert.equal(pdf.type, "application/pdf");
  await assert.rejects(fetchPdf("https://example.org", { fetcher: async () => new Response("<html>Sign in</html>") }), /instead of a PDF/);
  await assert.rejects(fetchPdf("https://example.org", { fetcher: async () => new Response("", { status: 403 }) }), /HTTP 403/);
  await assert.rejects(fetchPdf("https://example.org", { fetcher: async () => new Response("%PDF-1.7"), maxBytes: 5 }), /larger/);
  await assert.rejects(fetchPdf("https://example.org", { fetcher: async () => new Response("%PDF-1.7", { headers: { "Content-Length": "5000" } }), maxBytes: 5 }), /larger/);
});
