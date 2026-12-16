import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { startServer } from "../server/app.js";
import { setup, textAnnotation } from "./helpers.js";

const origin = `chrome-extension://${"a".repeat(32)}`;
async function server(t, connectorOptions) {
  const f = await setup(t);
  const s = await startServer({ home: path.join(f.directory, "connector-home"), port: 0, connectorOptions });
  t.after(() => s.close());
  const { token } = await (await fetch(`${s.url}/api/connector/token`)).json();
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  async function upload({ bytes, metadata = {}, tokenHeaders = headers, confirmation } = {}) {
    const form = new FormData();
    form.append("pdf", new Blob([bytes || await readFile(f.file)]), "../unsafe.pdf");
    form.append("metadata", JSON.stringify({ bibliography: { title: "Web paper", authors: [{ given: "Ada", family: "Lovelace" }], year: "2026" }, sourceUrl: "https://example.org/paper", pdfUrl: "https://example.org/paper.pdf", ...metadata }));
    return fetch(`${s.url}/api/connector/import`, {
      method: "POST", body: form,
      headers: { ...tokenHeaders, ...(confirmation && { "X-Paperbraid-Confirmation": confirmation }) },
    });
  }
  async function confirmedUpload(input) {
    const response = await upload(input);
    assert.equal(response.status, 409);
    const { duplicate } = await response.json();
    assert.ok(duplicate.confirmation);
    return upload({ ...input, confirmation: duplicate.confirmation });
  }
  return { ...f, s, headers, upload, confirmedUpload };
}

test("KiltHub imports the selected public PDF and its citation without downloading other attachments", async (t) => {
  const api = "https://api.figshare.com/v2";
  const sourceUrl = "https://kilthub.cmu.edu/articles/preprint/Example_Paper/33138296";
  const selectedPdf = api + "/file/download/67183613";
  const alternatePdf = api + "/file/download/67183614";
  const downloader = "https://ndownloader.figshare.com/files/67183613";
  const storage = "https://s3-eu-west-1.amazonaws.com/figshare-record/paper.pdf";
  const calls = [];
  let bytes;
  const figshareFetch = async (url, options) => {
    calls.push(url);
    if ([api + "/articles/33138296", api + "/articles/33138296/versions/1"].includes(url)) {
      assert.equal(options.redirect, "error");
      return Response.json({
        id: 33138296, title: "Figshare paper", doi: "10.1184/R1/33138296.v1",
        published_date: "2026-08-04T16:18:04Z",
        authors: [{ first_name: "Ada", last_name: "Lovelace" }],
        files: [
          { id: 67183614, name: "Supplement.pdf" },
          { id: 67183613, name: "Main paper.pdf" },
          { id: 67183615, name: "Source.txt" },
          { id: 67183616, name: "External.pdf", is_link_only: true },
        ],
      });
    }
    assert.equal(options.redirect, "manual");
    if (url === selectedPdf) return Response.redirect(downloader);
    if (url === downloader) return Response.redirect(storage);
    if (url === alternatePdf) return Response.redirect("https://example.org/download");
    assert.equal(url, storage);
    return new Response(bytes);
  };
  const f = await server(t, { figshareFetch });
  bytes = await readFile(f.file);
  const group = await f.s.groups.save(null, { name: "Repository papers" });
  const save = (details, headers = f.headers) => fetch(f.s.url + "/api/connector/figshare", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ sourceUrl, groupId: group.id, ...details }),
  });

  assert.equal((await save({}, { Origin: origin })).status, 401);
  assert.deepEqual(calls, []);
  const choices = await (await save()).json();
  assert.equal(choices.state, "choose");
  assert.deepEqual(choices.candidateNames, { [alternatePdf]: "Supplement.pdf", [selectedPdf]: "Main paper.pdf" });
  assert.equal((await (await save({ sourceUrl: sourceUrl + "?file=67183615" })).json()).state, "none");
  assert.equal((await save({ sourceUrl: sourceUrl + "?file=67183613", pdfUrl: alternatePdf })).status, 400);
  assert.equal((await save({ pdfUrl: alternatePdf })).status, 502);
  assert.ok(!calls.includes("https://example.org/download"));
  assert.equal((await f.s.store.library()).length, 0);

  const response = await save({ sourceUrl: sourceUrl + "/1?file=67183613" });
  assert.equal(response.status, 201);
  const { paperId } = await response.json();
  assert.deepEqual(calls.slice(-4), [api + "/articles/33138296/versions/1", selectedPdf, downloader, storage]);
  const doc = await f.s.store.detail(paperId);
  assert.equal(doc.document.title, "Figshare paper");
  assert.equal(doc.document.bibliography.authors[0].family, "Lovelace");
  assert.equal(doc.document.bibliography.publicationDate, "2026-08-04T16:18:04Z");
  assert.deepEqual(await readFile(doc.pdfPath), bytes);
  assert.deepEqual((await f.s.groups.get(group.id)).paperIds, [paperId]);
  const replay = await save({ pdfUrl: selectedPdf });
  assert.equal(replay.status, 409);
  const { duplicate } = await replay.json();
  assert.equal(duplicate.reason, "file");
  assert.equal(duplicate.paperId, paperId);
  assert.equal((await save({ pdfUrl: selectedPdf }, {
    ...f.headers, "X-Paperbraid-Confirmation": duplicate.confirmation,
  })).status, 200);
  assert.equal((await f.s.store.library()).length, 1);
});

test("connector pairs explicitly and never exposes general filesystem APIs to an extension", async (t) => {
  const f = await server(t);
  for (const headers of [{ Origin: "https://evil.example" }, { Origin: origin }]) {
    assert.equal((await fetch(`${f.s.url}/api/connector/token`, { headers })).status, 403);
  }
  assert.equal((await fetch(`${f.s.url}/api/connector/groups`, { headers: { Origin: origin } })).status, 401);
  const extensionFetch = { "Sec-Fetch-Site": "none", "Sec-Fetch-Dest": "empty" };
  assert.equal((await fetch(`${f.s.url}/api/connector/token`, { headers: extensionFetch })).status, 403);
  assert.equal((await fetch(`${f.s.url}/api/library`, { headers: extensionFetch })).status, 403);
  for (const route of ["/API/library", "/Api/library", "/API/health"])
    assert.equal((await fetch(f.s.url + route, { headers: extensionFetch })).status, 403);
  assert.equal((await fetch(`${f.s.url}/api/connector/token`, { headers: { "Sec-Fetch-Site": "same-origin" } })).status, 200);
  const groups = await fetch(`${f.s.url}/api/connector/groups`, { headers: f.headers });
  assert.equal(groups.status, 200);
  assert.equal(groups.headers.get("access-control-allow-origin"), origin);
  assert.equal((await fetch(`${f.s.url}/api/connector/groups`, { method: "OPTIONS", headers: { Origin: origin } })).status, 204);
  assert.equal((await fetch(`${f.s.url}/api/open`, { method: "POST", headers: { ...f.headers, "Content-Type": "application/json" }, body: JSON.stringify({ path: f.file }) })).status, 403);
  assert.equal((await f.upload({ tokenHeaders: { Origin: "https://evil.example", Authorization: f.headers.Authorization } })).status, 403);
});

test("web imports store metadata, group membership and preserve discussions on duplicate concurrent imports", async (t) => {
  const f = await server(t);
  const group = await f.s.groups.save(null, { name: "Seminar papers" });
  const response = await f.upload({ metadata: { groupId: group.id } });
  assert.equal(response.status, 201);
  const { paperId } = await response.json();
  await f.s.store.annotate(paperId, { ...textAnnotation, submit: true });
  const [request] = await f.s.store.pending(paperId);
  await f.s.store.reply(paperId, request.id, "An answer to keep.");
  await f.s.store.renamePaper(paperId, "My title");
  const before = await f.s.store.read(paperId);
  const responses = await Promise.all([f.confirmedUpload({ metadata: { groupId: group.id } }), f.confirmedUpload({ metadata: { groupId: group.id } })]);
  assert.deepEqual(responses.map((r) => r.status), [200, 200]);
  assert.equal((await f.s.store.library()).length, 1);
  assert.deepEqual((await f.s.groups.get(group.id)).paperIds, [paperId]);
  const after = await f.s.store.read(paperId);
  assert.deepEqual(after.annotations, before.annotations);
  assert.deepEqual(after.requests, before.requests);
  assert.equal(after.document.title, "My title");
  assert.equal(after.document.bibliography.authors[0].family, "Lovelace");
  const exported = await fetch(`${f.s.url}/api/citations`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groupIds: [group.id], online: false }) });
  assert.match((await exported.json()).bibtex, /Lovelace, Ada/);
});

test("Chrome warns about matching titles and DOIs before saving a new edition or changing a group", async (t) => {
  const f = await server(t);
  const { store, groups } = f.s;
  const { paperId } = await (await f.upload({ metadata: {
    bibliography: { title: "Analysis: A Network Study", doi: "10.1000/Test" },
  } })).json();
  await store.renamePaper(paperId, "Reading notes");
  const group = await groups.save(null, { name: "Another group" });
  const original = await store.read(paperId);
  const input = {
    bytes: Buffer.concat([await readFile(f.file), Buffer.from("\n% updated\n")]),
    metadata: { bibliography: { title: "  ANALYSIS   a network-study! " }, groupId: group.id },
  };
  const response = await f.upload(input);
  assert.equal(response.status, 409);
  const { duplicate } = await response.json();
  assert.equal(duplicate.reason, "title");
  assert.equal(duplicate.paperId, paperId);
  assert.equal(duplicate.title, "Reading notes");
  assert.ok(!JSON.stringify(duplicate).includes(store.home));
  const byDoi = await f.upload({
    ...input, metadata: { bibliography: { title: "A revised title", doi: "https://doi.org/10.1000/test" } },
    confirmation: duplicate.confirmation,
  });
  assert.equal(byDoi.status, 409);
  assert.equal((await byDoi.json()).duplicate.reason, "doi");
  const identical = await f.upload({ metadata: input.metadata });
  assert.equal(identical.status, 409);
  assert.equal((await identical.json()).duplicate.reason, "file");
  assert.deepEqual((await groups.get(group.id)).paperIds, []);
  assert.deepEqual(await store.read(paperId), original);
  assert.equal((await store.library()).length, 1);

  const accepted = await f.upload({ ...input, confirmation: duplicate.confirmation });
  assert.equal(accepted.status, 201);
  const next = await accepted.json();
  assert.notEqual(next.paperId, paperId);
  assert.deepEqual((await groups.get(group.id)).paperIds, [next.paperId]);
  assert.deepEqual(await store.read(paperId), original);
});

test("simultaneous local and Chrome imports save one PDF and warn the other caller", async (t) => {
  const f = await server(t);
  const bytes = await readFile(f.file);
  const responses = await Promise.all([
    f.upload({ bytes }),
    fetch(f.s.url + "/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/pdf", "X-Filename": "same-paper.pdf" },
      body: bytes,
    }),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  const [entry] = await f.s.store.library();
  const { duplicate } = await responses.find((response) => response.status === 409).json();
  assert.equal(duplicate.paperId, entry.id);
  assert.equal(duplicate.reason, "file");
  assert.equal((await f.s.store.library()).length, 1);
  const files = await readdir(path.join(f.s.store.home, "papers"));
  assert.equal(files.filter((filename) => filename.endsWith(".pdf")).length, 1);
});

test("invalid PDF files, metadata and nonexistent groups fail without importing papers", async (t) => {
  const f = await server(t);
  assert.equal((await f.upload({ bytes: Buffer.from("<html>login</html>") })).status, 400);
  assert.equal((await f.upload({ bytes: Buffer.from("%PDF-1.7\ncorrupted") })).status, 400);
  assert.equal((await f.upload({ metadata: { groupId: randomUUID() } })).status, 404);
  assert.equal((await f.upload({ metadata: { bibliography: { year: "not a year" } } })).status, 400);
  assert.equal((await f.s.store.library()).length, 0);
  assert.deepEqual(await readdir(path.join(f.s.store.home, "papers")), []);
});

test("the toolbar can file a saved paper into a group without uploading it again", async (t) => {
  const f = await server(t);
  const { paperId } = await (await f.upload()).json();
  const group = await f.s.groups.save(null, { name: "From Chrome" });
  const url = f.s.url + "/api/connector/papers/" + paperId + "/groups/" + group.id;
  assert.equal((await fetch(url, { method: "POST", headers: { Origin: origin } })).status, 401);
  for (let i = 0; i < 2; i++) {
    const response = await fetch(url, { method: "POST", headers: f.headers });
    assert.equal(response.status, 204);
  }
  assert.deepEqual((await f.s.groups.get(group.id)).paperIds, [paperId]);
  assert.equal((await f.s.store.library()).length, 1);
});

test("re-import upgrades fallback citation metadata and preserves user titles and discussions", async (t) => {
  const f = await server(t);
  const first = await (await f.upload({ metadata: { bibliography: { title: "short.pdf", titleSource: "fallback", type: "misc", typeSource: "fallback" } } })).json();
  await f.s.store.annotate(first.paperId, textAnnotation);
  const before = await f.s.store.read(first.paperId);
  const bibliography = { title: "The Actual Scholarly Title", titleSource: "metadata", type: "inproceedings", typeSource: "metadata", booktitle: "NSDI", authors: [{ given: "Ada", family: "Lovelace" }], year: "2026", publicationDate: "2026/5/21" };
  assert.equal((await f.confirmedUpload({ metadata: { bibliography } })).status, 200);
  const after = await f.s.store.read(first.paperId);
  assert.equal(after.document.bibliography.title, bibliography.title);
  assert.equal(after.document.bibliography.titleSource, "metadata");
  assert.equal(after.document.bibliography.type, "inproceedings");
  assert.equal(after.document.bibliography.typeSource, "metadata");
  assert.equal((await f.s.store.librarySummaries())[0].publicationDate, "2026-05-21");
  assert.deepEqual(after.annotations, before.annotations);
  await f.s.store.mutate(first.paperId, (doc) => { doc.document.bibliography.title = "User citation title"; doc.document.bibliography.titleSource = "user"; });
  await f.confirmedUpload({ metadata: { bibliography } });
  assert.equal((await f.s.store.read(first.paperId)).document.bibliography.title, "User citation title");
  await f.s.store.mutate(first.paperId, (doc) => { doc.document.bibliography.type = "misc"; doc.document.bibliography.typeSource = "fallback"; });
  await f.confirmedUpload({ metadata: { bibliography: { ...bibliography, type: "misc", typeSource: "metadata", eprint: "2401.12345" } } });
  assert.equal((await f.s.store.read(first.paperId)).document.bibliography.typeSource, "metadata");
});

test("unreadable old records do not block imports or overwrite their sidecars", async (t) => {
  const f = await server(t);
  const first = await (await f.upload()).json();
  const old = await f.s.store.entry(first.paperId);
  await writeFile(old.sidecarPath, "unreadable sidecar to preserve");
  const response = await f.confirmedUpload();
  assert.equal(response.status, 201);
  const second = await response.json();
  assert.equal(second.skipped, 1);
  assert.notEqual(second.paperId, first.paperId);
  assert.notEqual((await f.s.store.entry(second.paperId)).pdfPath, old.pdfPath);
  assert.equal(await readFile(old.sidecarPath, "utf8"), "unreadable sidecar to preserve");
  await rm(old.sidecarPath);
  const third = await f.confirmedUpload({ bytes: Buffer.concat([await readFile(f.file), Buffer.from("\n% another valid PDF version\n")]) });
  assert.equal(third.status, 201);
  assert.equal((await third.json()).skipped, 1);
  assert.equal((await f.s.store.library()).length, 3);
  assert.ok(await f.s.store.entry(first.paperId));
});

test("a duplicate restores a missing original PDF without changing paper ID or discussion history", async (t) => {
  const f = await server(t);
  const first = await (await f.upload()).json();
  await f.s.store.annotate(first.paperId, { ...textAnnotation, submit: true });
  const [request] = await f.s.store.pending(first.paperId);
  await f.s.store.reply(first.paperId, request.id, "Preserve this answer.");
  const original = await f.s.store.read(first.paperId);
  const entry = await f.s.store.entry(first.paperId);
  await rm(entry.pdfPath);
  const response = await f.confirmedUpload();
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.paperId, first.paperId);
  assert.equal(result.reused, true);
  assert.equal(result.restored, true);
  const after = await f.s.store.detail(first.paperId);
  assert.deepEqual(after.annotations, original.annotations);
  assert.deepEqual(after.requests, original.requests);
  assert.deepEqual(await readFile(entry.pdfPath), await readFile(f.file));
  assert.equal((await f.s.store.library()).length, 1);
});

test("a changed local PDF is never overwritten or reported as a successful duplicate import", async (t) => {
  const f = await server(t);
  const first = await (await f.upload()).json();
  const entry = await f.s.store.entry(first.paperId);
  const original = await readFile(entry.sidecarPath);
  const changed = Buffer.from("%PDF-Changed file to preserve");
  await writeFile(entry.pdfPath, changed);
  const response = await f.confirmedUpload();
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Restore its original PDF/);
  assert.deepEqual(await readFile(entry.pdfPath), changed);
  assert.deepEqual(await readFile(entry.sidecarPath), original);
});
