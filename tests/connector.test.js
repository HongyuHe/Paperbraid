import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { startServer } from "../server/app.js";
import { setup, textAnnotation } from "./helpers.js";

const origin = `chrome-extension://${"a".repeat(32)}`;
async function server(t) {
  const f = await setup(t);
  const s = await startServer({ home: path.join(f.directory, "connector-home"), port: 0 });
  t.after(() => s.close());
  const { token } = await (await fetch(`${s.url}/api/connector/token`)).json();
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  async function upload({ bytes, metadata = {}, tokenHeaders = headers } = {}) {
    const form = new FormData();
    form.append("pdf", new Blob([bytes || await readFile(f.file)]), "../unsafe.pdf");
    form.append("metadata", JSON.stringify({ bibliography: { title: "Web paper", authors: [{ given: "Ada", family: "Lovelace" }], year: "2026" }, sourceUrl: "https://example.org/paper", pdfUrl: "https://example.org/paper.pdf", ...metadata }));
    return fetch(`${s.url}/api/connector/import`, { method: "POST", headers: tokenHeaders, body: form });
  }
  return { ...f, s, headers, upload };
}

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
  const responses = await Promise.all([f.upload({ metadata: { groupId: group.id } }), f.upload({ metadata: { groupId: group.id } })]);
  assert.deepEqual(responses.map((r) => r.status), [200, 200]);
  assert.equal((await f.s.store.library()).length, 1);
  assert.deepEqual((await f.s.groups.get(group.id)).paperIds, [paperId]);
  const after = await f.s.store.read(paperId);
  assert.deepEqual(after.annotations, before.annotations);
  assert.deepEqual(after.requests, before.requests);
  assert.equal(after.document.title, "My title");
  assert.equal(after.document.bibliography.authors[0].family, "Lovelace");
  const exported = await fetch(`${f.s.url}/api/citations`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groupIds: [group.id] }) });
  assert.match((await exported.json()).bibtex, /Lovelace, Ada/);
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
  const bibliography = { title: "The Actual Scholarly Title", titleSource: "metadata", type: "inproceedings", typeSource: "metadata", booktitle: "NSDI", authors: [{ given: "Ada", family: "Lovelace" }], year: "2026" };
  assert.equal((await f.upload({ metadata: { bibliography } })).status, 200);
  const after = await f.s.store.read(first.paperId);
  assert.equal(after.document.bibliography.title, bibliography.title);
  assert.equal(after.document.bibliography.titleSource, "metadata");
  assert.equal(after.document.bibliography.type, "inproceedings");
  assert.equal(after.document.bibliography.typeSource, "metadata");
  assert.deepEqual(after.annotations, before.annotations);
  await f.s.store.mutate(first.paperId, (doc) => { doc.document.bibliography.title = "User citation title"; doc.document.bibliography.titleSource = "user"; });
  await f.upload({ metadata: { bibliography } });
  assert.equal((await f.s.store.read(first.paperId)).document.bibliography.title, "User citation title");
  await f.s.store.mutate(first.paperId, (doc) => { doc.document.bibliography.type = "misc"; doc.document.bibliography.typeSource = "fallback"; });
  await f.upload({ metadata: { bibliography: { ...bibliography, type: "misc", typeSource: "metadata", eprint: "2401.12345" } } });
  assert.equal((await f.s.store.read(first.paperId)).document.bibliography.typeSource, "metadata");
});

test("unreadable old records do not block imports or overwrite their sidecars", async (t) => {
  const f = await server(t);
  const first = await (await f.upload()).json();
  const old = await f.s.store.entry(first.paperId);
  await writeFile(old.sidecarPath, "unreadable sidecar to preserve");
  const response = await f.upload();
  assert.equal(response.status, 201);
  const second = await response.json();
  assert.equal(second.skipped, 1);
  assert.notEqual(second.paperId, first.paperId);
  assert.notEqual((await f.s.store.entry(second.paperId)).pdfPath, old.pdfPath);
  assert.equal(await readFile(old.sidecarPath, "utf8"), "unreadable sidecar to preserve");
  await rm(old.sidecarPath);
  const third = await f.upload({ bytes: Buffer.concat([await readFile(f.file), Buffer.from("\n% another valid PDF version\n")]) });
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
  const response = await f.upload();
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
  const response = await f.upload();
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Restore its original PDF/);
  assert.deepEqual(await readFile(entry.pdfPath), changed);
  assert.deepEqual(await readFile(entry.sidecarPath), original);
});
