import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { startServer } from "../server/app.js";
import { Store } from "../server/store.js";
import {
  setup,
  textAnnotation,
  regionAnnotation,
  waitUntil,
} from "./helpers.js";

async function serviceFor(t, options = {}) {
  const fixture = await setup(t);
  const service = await startServer({
    home: fixture.store.home,
    port: 0,
    ...options,
  });
  t.after(() => service.close());
  const request = async (
    route,
    body,
    method = body ? "POST" : "GET",
    headers = {},
  ) => {
    const response = await fetch(`${service.url}/api${route}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = response.status === 204 ? null : await response.json();
    return { response, data };
  };
  return { ...fixture, service, request };
}

async function confirmImport(request, route, body) {
  const { response, data } = await request(route, body);
  assert.equal(response.status, 409);
  assert.equal(data.duplicate.reason, "file");
  return request(route, body, "POST", { "X-Paperbraid-Confirmation": data.duplicate.confirmation });
}

test("HTTP opening, validation, search index, exports, and same-origin protection", async (t) => {
  const { service, request, file, paperId } = await serviceFor(t);
  let result = await confirmImport(request, "/open", { path: file });
  assert.equal(result.response.status, 201);
  result = await request(`/papers/${paperId}/annotations`, {
    ...textAnnotation,
    anchor: { ...textAnnotation.anchor, page: 99 },
  });
  assert.equal(result.response.status, 400);
  result = await request(`/papers/${paperId}/annotations`, {
    ...textAnnotation,
    anchor: {
      ...textAnnotation.anchor,
      rects: [{ x: 0.8, y: 0, width: 0.8, height: 1 }],
    },
  });
  assert.equal(result.response.status, 400);
  result = await request("/open", { path: file }, "POST", {
    Origin: "https://evil.example",
  });
  assert.equal(result.response.status, 403);
  result = await request(`/papers/${paperId}/index`);
  assert.equal(result.data.pages.length, 3);
  assert.match(result.data.pages[0].text, /A packet follows/);
  result = await request(`/papers/${paperId}/annotations`, textAnnotation);
  assert.equal(result.response.status, 201);
  const markdown = await fetch(
    `${service.url}/api/papers/${paperId}/export?format=markdown`,
  );
  assert.match(await markdown.text(), /What does the safety guarantee cover/);
  const json = await request(`/papers/${paperId}/export?format=json`);
  assert.equal(json.data.annotations.length, 1);
});

test("uploaded PDFs in the hidden library directory can be read and range-requested", async (t) => {
  const { directory, file } = await setup(t);
  const service = await startServer({
    home: path.join(directory, ".paperbraid"),
    port: 0,
  });
  t.after(() => service.close());
  const bytes = await readFile(file);
  const upload = (confirmation) =>
    fetch(`${service.url}/api/upload`, {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        "X-Filename": encodeURIComponent("Dropped paper.pdf"),
        ...(confirmation && { "X-Paperbraid-Confirmation": confirmation }),
      },
      body: bytes,
    });
  const response = await upload();
  assert.equal(response.status, 201);
  const paper = await response.json();
  assert.equal(
    path.dirname(paper.pdfPath),
    await realpath(path.join(service.store.home, "papers")),
  );
  const url = `${service.url}/api/papers/${paper.document.id}/pdf`;
  const pdf = await fetch(url);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get("content-type"), /^application\/pdf/);
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), bytes);
  const range = await fetch(url, { headers: { Range: "bytes=0-31" } });
  assert.equal(range.status, 206);
  assert.equal(
    range.headers.get("content-range"),
    `bytes 0-31/${bytes.length}`,
  );
  assert.deepEqual(
    Buffer.from(await range.arrayBuffer()),
    bytes.subarray(0, 32),
  );
  const repeated = await upload();
  assert.equal(repeated.status, 409);
  const { duplicate } = await repeated.json();
  assert.equal(duplicate.sameLocation, true);
  assert.equal(duplicate.paperId, paper.document.id);
  assert.equal((await (await upload(duplicate.confirmation)).json()).document.id, paper.document.id);
  assert.equal((await service.store.library()).length, 1);
  assert.equal(
    (await fetch(`${service.url}/api/papers/unknown/pdf`)).status,
    404,
  );
});

test("duplicate warnings precede writes and apply only to the reviewed file and library match", async (t) => {
  const { service, directory, file, request, paperId } = await serviceFor(t);
  const { store } = service;
  const bytes = await readFile(file);
  await store.renamePaper(paperId, "My private title");
  const entry = await store.entry(paperId);
  const original = await readFile(entry.sidecarPath);
  const localPath = path.join(directory, "another name.pdf");
  await writeFile(localPath, bytes);
  const exact = await request("/open", { path: localPath });
  assert.equal(exact.response.status, 409);
  assert.equal(exact.data.duplicate.paperId, paperId);
  assert.equal(exact.data.duplicate.reason, "file");
  assert.equal(exact.data.duplicate.sameLocation, false);
  await assert.rejects(readFile(localPath + ".paperbraid.json"), { code: "ENOENT" });

  const revised = Buffer.concat([bytes, Buffer.from("\n% revised version\n")]);
  const upload = (confirmation) => fetch(service.url + "/api/upload", {
    method: "POST", body: revised,
    headers: {
      "Content-Type": "application/pdf", "X-Filename": "revision.pdf",
      ...(confirmation && { "X-Paperbraid-Confirmation": confirmation }),
    },
  });
  const response = await upload(exact.data.duplicate.confirmation);
  assert.equal(response.status, 409);
  const { duplicate } = await response.json();
  assert.equal(duplicate.reason, "title");
  assert.equal(duplicate.title, "My private title");
  assert.equal(duplicate.paperId, paperId);
  assert.equal((await store.library()).length, 1);
  assert.ok(!(await readdir(store.home)).includes("papers"));
  assert.deepEqual(await readFile(entry.sidecarPath), original);

  const accepted = await upload(duplicate.confirmation);
  assert.equal(accepted.status, 201);
  assert.notEqual((await accepted.json()).document.id, paperId);
  assert.equal((await store.library()).length, 2);
  assert.equal((await upload(duplicate.confirmation)).status, 409);
  assert.deepEqual(await readFile(entry.sidecarPath), original);
});

test("group changes apply to the entire selection and preserve other members", async (t) => {
  const { service, request, paperId, file, directory } = await serviceFor(t);
  const { store, groups } = service;
  const others = [];
  for (const name of ["second.pdf", "third.pdf"]) {
    const copy = path.join(directory, name);
    await writeFile(copy, await readFile(file));
    others.push((await store.openPaper(copy)).document.id);
  }
  const [second, third] = others;
  const firstGroup = await groups.save(null, { name: "First", paperIds: [paperId, third] });
  const secondGroup = await groups.save(null, { name: "Second", paperIds: [paperId] });
  const update = (paperIds, add) => request(`/groups/${firstGroup.id}/papers`, { paperIds, add }, "PATCH");
  assert.equal((await update([paperId, "missing"], false)).response.status, 404);
  assert.deepEqual(await groups.get(firstGroup.id), firstGroup);
  assert.equal((await update([paperId, second], "false")).response.status, 400);
  assert.equal((await update([], true)).response.status, 400);
  assert.deepEqual((await update([paperId, second, second], true)).data.paperIds, [paperId, third, second]);
  assert.deepEqual((await update([paperId, second], false)).data.paperIds, [third]);
  assert.deepEqual(await groups.get(secondGroup.id), secondGroup);
});

test("deleting a paper removes all memberships and preserves its PDF and conversation history", async (t) => {
  const { service, request, file, directory, paperId } = await serviceFor(t);
  const { store, groups } = service;
  const otherFile = path.join(directory, "other.pdf");
  await writeFile(otherFile, await readFile(file));
  const other = await store.openPaper(otherFile);
  const first = await groups.save(null, {
    name: "First",
    paperIds: [paperId, other.document.id],
  });
  const second = await groups.save(null, {
    name: "Second",
    paperIds: [paperId],
  });
  const annotation = await store.annotate(paperId, {
    ...textAnnotation,
    submit: true,
    provider: "manual",
  });
  await store.reply(
    paperId,
    (await store.pending(paperId))[0].id,
    "Saved answer.",
  );
  await store.ask(paperId, annotation.id, {
    text: "Explain further.",
    provider: "manual",
  });
  await store.reply(
    paperId,
    (await store.pending(paperId))[0].id,
    "Saved follow-up answer.",
  );
  const entry = await store.entry(paperId);
  const savedPdf = await readFile(file);
  const savedSidecar = await readFile(entry.sidecarPath);
  const result = await request(`/papers/${paperId}`, undefined, "DELETE");
  assert.equal(result.response.status, 204);
  assert.deepEqual(
    (await store.library()).map((paper) => paper.id),
    [other.document.id],
  );
  assert.deepEqual((await groups.get(first.id)).paperIds, [other.document.id]);
  assert.deepEqual((await groups.get(second.id)).paperIds, []);
  assert.equal((await request(`/papers/${paperId}`)).response.status, 404);
  assert.equal(
    (await fetch(`${service.url}/api/papers/${paperId}/pdf`)).status,
    404,
  );
  assert.deepEqual(await readFile(file), savedPdf);
  assert.deepEqual(await readFile(entry.sidecarPath), savedSidecar);
  assert.equal(
    (await request(`/papers/${paperId}`, undefined, "DELETE")).response.status,
    404,
  );
  const reopened = await confirmImport(request, "/open", { path: file });
  assert.equal(reopened.response.status, 201);
  assert.equal(reopened.data.document.id, paperId);
  assert.deepEqual(
    reopened.data.annotations,
    JSON.parse(savedSidecar).annotations,
  );
  assert.deepEqual((await groups.get(second.id)).paperIds, []);
});

test("permanent deletion removes only this paper's files, backups, chats and memberships", async (t) => {
  const { service, request, file, directory, paperId } = await serviceFor(t);
  const { store, groups } = service;
  const annotation = await store.annotate(paperId, { ...textAnnotation, submit: true, provider: "manual" });
  await store.reply(paperId, (await store.pending(paperId))[0].id, "An answer to delete.");
  await store.ask(paperId, annotation.id, { text: "A pending follow-up.", provider: "manual" });
  const entry = await store.entry(paperId);
  const snapshot = await readFile(entry.sidecarPath);
  const pdf = await readFile(file);
  const otherFile = path.join(directory, "other.pdf");
  await writeFile(otherFile, pdf);
  const other = await store.openPaper(otherFile);
  const group = await groups.save(null, { name: "Research", paperIds: [paperId, other.document.id] });
  const files = [entry.pdfPath, entry.sidecarPath, entry.sidecarPath + ".bak"];
  const queued = (await store.pending(paperId))[0];
  const packet = (await request("/papers/" + paperId + "/requests/" + queued.id)).data;
  assert.match(await readFile(packet.promptPath, "utf8"), /An answer to delete/);
  const abandonedLookup = path.join(path.dirname(packet.promptPath), `lookup-${crypto.randomUUID()}.json`);
  await writeFile(abandonedLookup, "interrupted paper lookup");
  files.push(abandonedLookup);
  files.push(packet.promptPath, path.join(path.dirname(packet.promptPath), "paper-id"));
  const legacyCache = path.join(store.home, "requests", "previously-deleted-question");
  await mkdir(legacyCache);
  await writeFile(path.join(legacyCache, "prompt.md"), packet.prompt);
  await writeFile(path.join(legacyCache, "region-1.png"), "selected figure");
  await writeFile(path.join(legacyCache, "separate-file.txt"), "unrelated file");
  files.push(path.join(legacyCache, "prompt.md"), path.join(legacyCache, "region-1.png"));
  const otherCache = path.join(store.home, "requests", "other-paper");
  await mkdir(otherCache);
  await writeFile(path.join(otherCache, "paper-id"), other.document.id);
  await writeFile(path.join(otherCache, "prompt.md"), packet.prompt);
  for (const target of [
    file + ".paperpie.json", file + ".paperpie.json.bak", entry.sidecarPath + ".before-paperbraid.bak",
    path.join(store.home, "sync-backups", "batch", paperId, "annotations.json"),
    path.join(store.home, "sync-staging", "plan", ".paperbraid", "papers", paperId, "annotations.json"),
    path.join(store.home, "sync-staging", "plan", ".paperbraid", "papers", paperId, "paper.pdf"),
  ]) {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, target.endsWith(".pdf") ? pdf : snapshot);
    files.push(target);
  }
  const unrelatedLegacy = file + ".paperchat.json";
  await writeFile(unrelatedLegacy, JSON.stringify(await store.read(other.document.id)));
  const { response, data } = await request("/papers/" + paperId, { permanent: true, expectedPdfPath: entry.pdfPath }, "DELETE");
  assert.equal(response.status, 200);
  assert.deepEqual(data, { permanent: true, annotationIds: [annotation.id] });
  for (const deleted of files) await assert.rejects(readFile(deleted), { code: "ENOENT" });
  assert.deepEqual((await groups.get(group.id)).paperIds, [other.document.id]);
  assert.deepEqual((await store.library()).map((paper) => paper.id), [other.document.id]);
  assert.deepEqual(await store.pending(), []);
  await assert.rejects(store.reply(paperId, "late", "Late answer."), /not found/i);
  assert.deepEqual(await readFile(otherFile), pdf);
  assert.equal(JSON.parse(await readFile(unrelatedLegacy)).document.id, other.document.id);
  assert.equal(await readFile(path.join(otherCache, "prompt.md"), "utf8"), packet.prompt);
  assert.equal(await readFile(path.join(legacyCache, "separate-file.txt"), "utf8"), "unrelated file");
});

test("permanent deletion checks the confirmed path and PDF before removing annotations", async (t) => {
  const { service, request, file, paperId } = await serviceFor(t);
  await service.store.annotate(paperId, textAnnotation);
  const entry = await service.store.entry(paperId);
  const sidecar = await readFile(entry.sidecarPath);
  const route = "/papers/" + paperId;
  assert.equal((await request(route, { permanent: "true" }, "DELETE")).response.status, 400);
  assert.equal((await request(route, { permanent: true, expectedPdfPath: file + ".moved" }, "DELETE")).response.status, 409);
  await writeFile(file, "a replacement at the same path");
  assert.equal((await request(route, { permanent: true }, "DELETE")).response.status, 409);
  assert.equal(await readFile(file, "utf8"), "a replacement at the same path");
  assert.deepEqual(await readFile(entry.sidecarPath), sidecar);
  assert.equal((await service.store.library()).length, 1);
  await rm(file);
  assert.equal((await request(route, { permanent: true }, "DELETE")).response.status, 200);
  await assert.rejects(readFile(entry.sidecarPath), { code: "ENOENT" });
  await assert.rejects(readFile(entry.sidecarPath + ".bak"), { code: "ENOENT" });
});

test("deleting a paper cancels queued questions and stops its running agent", async (t) => {
  const saved = process.env.PAPERBRAID_CODEX_BIN;
  process.env.PAPERBRAID_CODEX_BIN = path.resolve("tests/fake-agent.cjs");
  t.after(() => {
    if (saved) process.env.PAPERBRAID_CODEX_BIN = saved;
    else delete process.env.PAPERBRAID_CODEX_BIN;
  });
  const { service, request, file, paperId } = await serviceFor(t);
  const { store, agents } = service;
  await store.annotate(paperId, {
    ...textAnnotation,
    submit: true,
    provider: "manual",
  });
  const running = await request(`/papers/${paperId}/annotations`, {
    ...textAnnotation,
    note: "wait until cancelled",
    submit: true,
    provider: "codex",
  });
  await waitUntil(async () =>
    [...agents.running.values()].some((job) => job.process?.pid),
  );
  const entry = await store.entry(paperId);
  assert.equal(
    (await request(`/papers/${paperId}`, undefined, "DELETE")).response.status,
    204,
  );
  await waitUntil(async () => agents.running.size === 0);
  const sidecar = JSON.parse(await readFile(entry.sidecarPath, "utf8"));
  assert.equal(sidecar.annotations.length, 2);
  assert.equal(sidecar.requests.length, 2);
  assert.ok(
    sidecar.requests.every((request) => request.status === "cancelled"),
  );
  assert.equal(
    sidecar.annotations.find((annotation) => annotation.id === running.data.id)
      .threads[0].messages[1].state,
    "cancelled",
  );
  await store.openPaper(file);
  assert.deepEqual(await store.pending(paperId), []);
  await request(`/papers/${paperId}/annotations`, {
    ...textAnnotation, note: "wait until cancelled", submit: true, provider: "codex",
  });
  await waitUntil(() => [...agents.running.values()].some((job) => job.process?.pid));
  const [jobId] = agents.running.keys();
  const prompt = path.join(store.home, "requests", jobId, "prompt.md");
  assert.ok((await readFile(prompt)).length > 0);
  assert.ok((await readdir(path.dirname(prompt))).some((name) => name.startsWith("lookup-")));
  assert.equal((await request(`/papers/${paperId}`, { permanent: true }, "DELETE")).response.status, 200);
  await waitUntil(() => agents.running.size === 0);
  await assert.rejects(readFile(prompt), { code: "ENOENT" });
  await assert.rejects(readdir(path.dirname(prompt)), { code: "ENOENT" });
  await assert.rejects(readFile(entry.sidecarPath), { code: "ENOENT" });
});

test("a missing PDF can be removed from the library without losing its sidecar", async (t) => {
  const { service, request, file, paperId } = await serviceFor(t);
  const entry = await service.store.entry(paperId);
  const sidecar = await readFile(entry.sidecarPath);
  await rm(file);
  assert.equal(
    (await request(`/papers/${paperId}`, undefined, "DELETE")).response.status,
    204,
  );
  assert.deepEqual(await service.store.library(), []);
  assert.deepEqual(await readFile(entry.sidecarPath), sidecar);
});

test("deleting submitted questions preserves annotations, other turns, and current and archived threads", async (t) => {
  const { service, request, paperId } = await serviceFor(t);
  const { store } = service;
  const annotation = await store.annotate(paperId, {
    ...textAnnotation,
    submit: true,
    provider: "manual",
  });
  const first = (await store.pending(paperId))[0];
  await store.reply(paperId, first.id, "First answer stays.");
  const second = await store.ask(paperId, annotation.id, {
    text: "Delete this follow-up.",
    provider: "manual",
  });
  await store.reply(paperId, second.id, "Delete this answer.");
  const third = await store.ask(paperId, annotation.id, {
    text: "Keep this follow-up.",
    provider: "manual",
  });
  await store.reply(paperId, third.id, "Third answer stays.");
  assert.equal(
    (
      await request(
        `/papers/${paperId}/requests/${second.id}`,
        undefined,
        "DELETE",
      )
    ).response.status,
    204,
  );
  let doc = await store.read(paperId);
  assert.deepEqual(
    doc.requests.map((request) => request.id),
    [first.id, third.id],
  );
  assert.deepEqual(doc.annotations[0].anchor, annotation.anchor);
  assert.equal(doc.annotations[0].note, annotation.note);
  assert.deepEqual(
    doc.annotations[0].threads[0].messages.map((message) => message.text),
    [
      textAnnotation.note,
      "First answer stays.",
      "Keep this follow-up.",
      "Third answer stays.",
    ],
  );
  const markdown = await fetch(
    `${service.url}/api/papers/${paperId}/export?format=markdown`,
  );
  assert.doesNotMatch(await markdown.text(), /Delete this/);
  const late = await request(`/papers/${paperId}/requests/${second.id}/reply`, {
    text: "Late deleted answer.",
  });
  assert.equal(late.response.status, 404);
  assert.equal(
    (
      await request(
        `/papers/${paperId}/requests/${second.id}`,
        undefined,
        "DELETE",
      )
    ).response.status,
    404,
  );
  await store.updateAnnotation(paperId, annotation.id, {
    note: "New original question.",
    restart: true,
    submit: true,
    provider: "manual",
  });
  const current = await store.read(paperId);
  assert.equal(
    (
      await request(
        `/papers/${paperId}/requests/${first.id}`,
        undefined,
        "DELETE",
      )
    ).response.status,
    204,
  );
  doc = await store.read(paperId);
  assert.equal(doc.annotations[0].note, "New original question.");
  assert.equal(
    doc.annotations[0].activeThreadId,
    current.annotations[0].activeThreadId,
  );
  assert.deepEqual(
    doc.annotations[0].threads[1],
    current.annotations[0].threads[1],
  );
  assert.deepEqual(
    doc.annotations[0].threads[0].messages.map((message) => message.text),
    ["Keep this follow-up.", "Third answer stays."],
  );
  const reloaded = await new Store({ home: store.home }).init();
  assert.deepEqual((await reloaded.read(paperId)).annotations, doc.annotations);
});

test("deleting queued and running questions stops their requests and allows another question", async (t) => {
  const saved = process.env.PAPERBRAID_CODEX_BIN;
  process.env.PAPERBRAID_CODEX_BIN = path.resolve("tests/fake-agent.cjs");
  t.after(() => {
    if (saved) process.env.PAPERBRAID_CODEX_BIN = saved;
    else delete process.env.PAPERBRAID_CODEX_BIN;
  });
  const { service, request, paperId } = await serviceFor(t);
  const { store, agents } = service;
  const annotation = await store.annotate(paperId, {
    ...textAnnotation,
    submit: true,
    provider: "manual",
  });
  const queued = (await store.pending(paperId))[0];
  assert.equal(
    (
      await request(
        `/papers/${paperId}/requests/${queued.id}`,
        undefined,
        "DELETE",
      )
    ).response.status,
    204,
  );
  const running = await request(
    `/papers/${paperId}/annotations/${annotation.id}/ask`,
    { text: "wait until cancelled", provider: "codex" },
  );
  assert.equal(running.response.status, 202);
  await waitUntil(async () =>
    [...agents.running.values()].some((job) => job.process?.pid),
  );
  assert.equal(
    (
      await request(
        `/papers/${paperId}/requests/${running.data.id}`,
        undefined,
        "DELETE",
      )
    ).response.status,
    204,
  );
  await waitUntil(async () => agents.running.size === 0);
  const doc = await store.read(paperId);
  assert.deepEqual(doc.requests, []);
  assert.deepEqual(doc.annotations[0].threads[0].messages, []);
  assert.equal(doc.annotations[0].note, textAnnotation.note);
  assert.deepEqual(doc.annotations[0].anchor, annotation.anchor);
  const next = await request(
    `/papers/${paperId}/annotations/${annotation.id}/ask`,
    { text: "A new submitted question.", provider: "manual" },
  );
  assert.equal(next.response.status, 202);
  assert.equal((await store.pending(paperId)).length, 1);
  assert.equal((await store.pending(paperId))[0].id, next.data.id);
});

test("external sidecar replies update the browser event stream", async (t) => {
  const { store, service, paperId } = await serviceFor(t);
  await store.annotate(paperId, { ...textAnnotation, submit: true });
  const request = (await store.pending(paperId))[0];
  const abort = new AbortController();
  const response = await fetch(`${service.url}/api/events`, {
    signal: abort.signal,
  });
  const reader = response.body.getReader();
  await reader.read();
  await new Promise((resolve) => setTimeout(resolve, 150));
  const external = await new Store({ home: store.home }).init();
  await external.reply(
    paperId,
    request.id,
    "An answer written by the current agent.",
  );
  const event = await Promise.race([
    reader.read(),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("No file watcher event")), 5000),
    ),
  ]);
  assert.match(new TextDecoder().decode(event.value), /event: paper/);
  abort.abort();
  await reader.cancel().catch(() => {});
  assert.equal(
    (await service.store.read(paperId)).annotations[0].threads[0].messages[1]
      .text,
    "An answer written by the current agent.",
  );
});

test("reading, notes, groups, and preparing context never spawn an agent", async (t) => {
  let spawns = 0;
  const { service, request, paperId } = await serviceFor(t, {
    agentOptions: {
      spawnProcess: () => {
        spawns++;
        throw new Error("Must stay dormant");
      },
    },
  });
  await request(`/papers/${paperId}`);
  await request(`/papers/${paperId}/annotations`, {
    ...textAnnotation,
    provider: "codex",
  });
  const group = await request("/groups", {
    name: "Reading group",
    paperIds: [paperId],
  });
  await request("/context", { groupId: group.data.id });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(spawns, 0);
  assert.equal((await service.store.pending()).length, 0);
});

test("Codex and Claude adapters attach figure images, offer lookup and remove temporary text after answering", async (t) => {
  const fake = path.resolve("tests/fake-agent.cjs");
  const saved = [
    process.env.PAPERBRAID_CODEX_BIN,
    process.env.PAPERBRAID_CLAUDE_BIN,
  ];
  process.env.PAPERBRAID_CODEX_BIN = fake;
  process.env.PAPERBRAID_CLAUDE_BIN = fake;
  t.after(() => {
    if (saved[0]) process.env.PAPERBRAID_CODEX_BIN = saved[0];
    else delete process.env.PAPERBRAID_CODEX_BIN;
    if (saved[1]) process.env.PAPERBRAID_CLAUDE_BIN = saved[1];
    else delete process.env.PAPERBRAID_CLAUDE_BIN;
  });
  const { store, request, paperId, service } = await serviceFor(t);
  for (const provider of ["codex", "claude"]) {
    const result = await request(`/papers/${paperId}/annotations`, {
      ...regionAnnotation,
      submit: true,
      provider,
    });
    const a = await waitUntil(async () => {
      const doc = await store.read(paperId);
      const a = doc.annotations.find((a) => a.id === result.data.id);
      return a.threads[0].messages[1]?.state === "complete" ? a : null;
    });
    assert.match(a.threads[0].messages[1].text, /with 1 image/);
    await waitUntil(() => service.agents.running.size === 0);
    const folder = path.join(store.home, "requests", a.threads[0].messages[1].requestId);
    assert.match(await readFile(path.join(folder, "prompt.md"), "utf8"), /search_paper.*read_page/);
    assert.deepEqual((await readdir(folder)).sort(), ["paper-id", "prompt.md", "region-1.png"]);
  }
});

test("failed agent calls can be retried and running calls can be cancelled", async (t) => {
  const saved = process.env.PAPERBRAID_CODEX_BIN;
  process.env.PAPERBRAID_CODEX_BIN = path.resolve("tests/fake-agent.cjs");
  t.after(() => {
    if (saved) process.env.PAPERBRAID_CODEX_BIN = saved;
    else delete process.env.PAPERBRAID_CODEX_BIN;
  });
  const { store, request, paperId, service } = await serviceFor(t);
  const failed = await request(`/papers/${paperId}/annotations`, {
    ...textAnnotation,
    note: "Please simulate a failure.",
    submit: true,
    provider: "codex",
  });
  const failure = await waitUntil(async () =>
    (await store.read(paperId)).requests.find(
      (r) => r.annotationId === failed.data.id && r.status === "failed",
    ),
  );
  assert.match(failure.error, /Fixture provider failed/);
  const retry = await request(
    `/papers/${paperId}/requests/${failure.id}/retry`,
    {},
  );
  assert.equal(retry.response.status, 202);
  const cancelled = await request(`/papers/${paperId}/annotations`, {
    ...textAnnotation,
    note: "wait until cancelled",
    submit: true,
    provider: "codex",
  });
  const running = await waitUntil(async () =>
    (await store.read(paperId)).requests.find(
      (r) => r.annotationId === cancelled.data.id && r.status === "running",
    ),
  );
  const cancel = await request(
    `/papers/${paperId}/requests/${running.id}/cancel`,
    {},
  );
  assert.equal(cancel.data.status, "cancelled");
  await waitUntil(
    async () =>
      !(await store.read(paperId)).requests.some(
        (r) => r.id === running.id && r.status === "running",
      ),
  );
  await waitUntil(() => service.agents.running.size === 0);
  for (const id of [failure.id, running.id]) {
    assert.deepEqual((await readdir(path.join(store.home, "requests", id))).sort(), ["paper-id", "prompt.md"]);
  }
});

test("Zotero import handles personal and group libraries, multiple PDFs, and local file URLs", async (t) => {
  const fixture = await setup(t);
  const calls = [];
  const zoteroServer = createServer((req, res) => {
    calls.push(req.url);
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/users/0/groups")
      return res.end(
        JSON.stringify([{ id: 1234, data: { name: "Network research" } }]),
      );
    if (req.url.includes("/items/top?")) {
      res.setHeader("Total-Results", "123");
      return res.end(
        JSON.stringify([
          {
            key: "PARENT01",
            data: {
              itemType: "conferencePaper",
              title: "A Zotero paper",
              date: "2026",
              creators: [{ lastName: "Researcher" }],
            },
          },
        ]),
      );
    }
    if (req.url.endsWith("/PARENT01/children?format=json"))
      return res.end(
        JSON.stringify([
          {
            key: "ATTACH01",
            data: {
              itemType: "attachment",
              filename: "paper.pdf",
              contentType: "application/pdf",
            },
          },
          {
            key: "ATTACH02",
            data: {
              itemType: "attachment",
              filename: "appendix.pdf",
              contentType: "application/pdf",
            },
          },
        ]),
      );
    if (req.url.endsWith("/ATTACH01/file/view/url")) {
      res.setHeader("Content-Type", "text/plain");
      return res.end(pathToFileURL(fixture.file).href);
    }
    if (
      req.url.includes("/ATTACH01/children?") &&
      req.url.includes("itemType=annotation")
    )
      return res.end(
        JSON.stringify([
          {
            key: "ANN00001",
            data: {
              itemType: "annotation",
              parentItem: "ATTACH01",
              annotationType: "highlight",
              annotationText:
                "A packet follows a sequence of forwarding decisions.",
              annotationComment: "Imported Zotero comment",
              annotationColor: "#ff6666",
              annotationPosition: JSON.stringify({
                pageIndex: 0,
                rects: [[47, 400, 280, 445]],
              }),
            },
          },
        ]),
      );
    if (req.url.endsWith("/PARENT01"))
      return res.end(
        JSON.stringify({
          key: "PARENT01",
          data: { itemType: "conferencePaper", title: "A Zotero paper" },
        }),
      );
    if (req.url.endsWith("/ATTACH01"))
      return res.end(
        JSON.stringify({
          key: "ATTACH01",
          data: {
            itemType: "attachment",
            parentItem: "PARENT01",
            contentType: "application/pdf",
            filename: "paper.pdf",
          },
        }),
      );
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((resolve) => zoteroServer.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => zoteroServer.close(resolve)));
  const { request } = await serviceFor(t, {
    zoteroOptions: { base: `http://127.0.0.1:${zoteroServer.address().port}` },
  });
  const libraries = await request("/zotero/libraries");
  assert.equal(libraries.data[1].id, "groups/1234");
  const search = await request(
    "/zotero/search?q=network&library=groups/1234&start=100",
  );
  assert.equal(search.data.total, 123);
  assert.equal(search.data.start, 100);
  const attachments = await request(
    "/zotero/items/PARENT01/attachments?library=groups/1234",
  );
  assert.equal(attachments.data.length, 2);
  const imported = await confirmImport(request, "/zotero/import", {
    key: "ATTACH01",
    library: "groups/1234",
  });
  assert.equal(imported.response.status, 201);
  assert.equal(imported.data.document.zotero.attachmentKey, "ATTACH01");
  assert.equal(imported.data.annotations[0].note, "Imported Zotero comment");
  assert.equal(imported.data.annotations[0].color, "#ff6666");
  assert.equal(imported.data.zoteroImport.added, 1);
  assert.equal(imported.data.requests.length, 0);
  const repeated = await confirmImport(request, "/zotero/import", {
    key: "ATTACH01",
    library: "groups/1234",
  });
  assert.deepEqual(repeated.data.annotations, imported.data.annotations);
  assert.equal(repeated.data.zoteroImport.unchanged, 1);
  assert.ok(calls.some((c) => c.startsWith("/api/groups/1234/")));
});

test("Zotero API-disabled errors are actionable and leave the library unchanged", async (t) => {
  const server = createServer((req, res) => {
    res.statusCode = 403;
    res.end("Forbidden");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { request, store } = await serviceFor(t, {
    zoteroOptions: { base: `http://127.0.0.1:${server.address().port}` },
  });
  const response = await request("/zotero/search?q=anything");
  assert.equal(response.response.status, 503);
  assert.match(response.data.error, /Settings → Advanced/);
  assert.equal((await store.library()).length, 1);
});
