import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { Store } from "../server/store.js";
import { responseHash, responseText } from "../server/response-selections.js";
import { requestPacket, exportMarkdown, buildContextBundle } from "../server/context.js";
import { buildInvocation } from "../server/agents.js";
import { setup, textAnnotation, waitUntil } from "./helpers.js";
import { startServer } from "../server/app.js";
import { MAX_RESPONSE_SELECTIONS } from "../shared/response-selections.js";

const answer = "The **flow table** stores rules.\n\nThe controller installs them. The equation $x^2 + y^2$ describes a different example.\n\nThe flow table can change.";
async function answered(t) {
  const f = await setup(t);
  const annotation = await f.store.annotate(f.paperId, { ...textAnnotation, submit: true });
  const [sourceRequest] = await f.store.pending(f.paperId);
  await f.store.reply(f.paperId, sourceRequest.id, answer);
  return { ...f, annotation, sourceRequest };
}
function quote(f, text, comment = "") {
  const rendered = responseText(answer);
  const start = rendered.indexOf(text);
  assert.ok(start >= 0);
  return { id: randomUUID(), threadId: f.sourceRequest.threadId, messageId: f.sourceRequest.messageId, sourceHash: responseHash(answer), start, end: start + text.length, text, comment };
}

test("response text projection preserves formatted text and original LaTeX without duplicated math glyphs", () => {
  assert.equal(responseText("Some **bold** text and [a link](https://example.org)."), "Some bold text and a link.\n");
  assert.equal(responseText("Equation $x^2$."), "Equation $x^2$.\n");
  assert.match(responseText("Inline \\(x^2\\) and\n\n\\[y^2\\]"), /\$x\^2\$.*\$y\^2\$/s);
  assert.equal(responseText("A &amp; B and `a_b`"), "A & B and a_b\n");
  assert.equal(responseText("![chart](https://example.org/chart.png)"), "chart\n");
});

test("multiple response quotes and individual comments persist in questions, context packets and exports", async (t) => {
  const f = await answered(t);
  const selections = [quote(f, "flow table stores rules", "Which rules?"), quote(f, "$x^2 + y^2$", "Explain this formula.")];
  const request = await f.store.ask(f.paperId, f.annotation.id, { text: "Compare these passages.", expectedThreadId: f.annotation.activeThreadId, responseSelections: selections, provider: "codex" });
  const reopened = await new Store({ home: f.store.home }).init();
  const doc = await reopened.read(f.paperId);
  const saved = doc.requests.find((item) => item.id === request.id);
  const message = doc.annotations[0].threads[0].messages.find((item) => item.id === saved.userMessageId);
  assert.equal(saved.responseSelections.length, 2);
  assert.deepEqual(message.responseSelections, saved.responseSelections);
  assert.match(saved.responseSelections[0].contextBefore, /The /);
  assert.match(saved.responseSelections[0].contextAfter, /controller/);
  const packet = await requestPacket(reopened, f.paperId, request.id);
  assert.deepEqual(packet.responseSelections, saved.responseSelections);
  assert.match(packet.prompt, /Which rules\?/);
  assert.match(packet.prompt, /Explain this formula/);
  assert.match(packet.prompt, /Response selection 2/);
  assert.match(buildInvocation("codex", packet).input, /Quoted|quoted/);
  assert.equal(buildInvocation("claude", packet).command, "claude");
  const markdown = exportMarkdown(doc);
  assert.match(markdown, /\*\*Quoted response 1\*\*/);
  assert.match(markdown, /Which rules\?/);
  const bundle = await buildContextBundle(reopened, f.groups, { paperIds: [f.paperId] });
  assert.match(await readFile(bundle.contextPath, "utf8"), /Explain this formula/);
  const manifest = JSON.parse(await readFile(bundle.manifestPath));
  assert.deepEqual(manifest.papers[0].requests.find((item) => item.id === request.id).responseSelections, saved.responseSelections);
});

test("selection-only comments can be submitted, but unasked quotes do not create requests", async (t) => {
  const f = await answered(t);
  await assert.rejects(f.store.ask(f.paperId, f.annotation.id, { responseSelections: [quote(f, "flow table")] }), /question or comment/);
  assert.equal((await f.store.pending(f.paperId)).length, 0);
  const request = await f.store.ask(f.paperId, f.annotation.id, { responseSelections: [quote(f, "flow table", "Please explain.")] });
  assert.equal(request.question, "Please address my comments on the selected passages.");
  assert.equal(request.responseSelections[0].comment, "Please explain.");
});

test("older completed replies without state or with a custom provider can be quoted safely", async (t) => {
  const f = await answered(t);
  await f.store.mutate(f.paperId, (doc) => {
    const message = doc.annotations[0].threads[0].messages.find((item) => item.id === f.sourceRequest.messageId);
    delete message.state;
    message.provider = "external research agent";
  });
  const request = await f.store.ask(f.paperId, f.annotation.id, { text: "Explain this.", responseSelections: [quote(f, "flow table")] });
  assert.equal(request.responseSelections[0].provider, "manual");
  assert.equal((await f.store.read(f.paperId)).requests.find((item) => item.id === request.id).responseSelections.length, 1);
});

test("forged, stale, cross-annotation and duplicate response anchors are rejected atomically", async (t) => {
  const f = await answered(t);
  const selection = quote(f, "flow table");
  const before = await f.store.read(f.paperId);
  for (const changed of [
    { text: "invented quote" }, { sourceHash: "0".repeat(64) }, { messageId: randomUUID() },
    { threadId: randomUUID() }, { start: selection.start + 1 }, { end: 1999999 },
  ]) await assert.rejects(f.store.ask(f.paperId, f.annotation.id, { text: "Explain", responseSelections: [{ ...selection, ...changed }] }));
  await assert.rejects(f.store.ask(f.paperId, f.annotation.id, { text: "Explain", responseSelections: [selection, { ...selection, id: randomUUID() }] }), /more than once/);
  await assert.rejects(f.store.ask(f.paperId, f.annotation.id, { text: "Explain", responseSelections: Array.from({ length: MAX_RESPONSE_SELECTIONS + 1 }, () => ({ ...selection, id: randomUUID() })) }));
  assert.deepEqual(await f.store.read(f.paperId), before);
  const other = await f.store.annotate(f.paperId, textAnnotation);
  await assert.rejects(f.store.ask(f.paperId, other.id, { text: "Explain", responseSelections: [selection] }), /unavailable/);
  await f.store.mutate(f.paperId, (doc) => { doc.annotations[0].threads[0].messages.find((item) => item.id === f.sourceRequest.messageId).text = "Changed response"; });
  await assert.rejects(f.store.ask(f.paperId, f.annotation.id, { text: "Explain", responseSelections: [selection] }), /response changed/);
});

test("archived responses can be quoted in the current thread and stale destinations are rejected", async (t) => {
  const f = await answered(t);
  const selection = quote(f, "flow table", "Revisit this.");
  const updated = await f.store.updateAnnotation(f.paperId, f.annotation.id, { note: "A new question", restart: true });
  await assert.rejects(f.store.ask(f.paperId, f.annotation.id, { text: "Explain", expectedThreadId: selection.threadId, responseSelections: [selection] }), /thread changed/);
  const request = await f.store.ask(f.paperId, f.annotation.id, { text: "Explain", expectedThreadId: updated.activeThreadId, responseSelections: [selection] });
  assert.equal(request.threadId, updated.activeThreadId);
  assert.equal(request.responseSelections[0].threadId, selection.threadId);
  assert.match((await requestPacket(f.store, f.paperId, request.id)).prompt, /Revisit this/);
});

test("quotes survive deleting their source question, retrying their own request and combining annotations", async (t) => {
  const f = await answered(t);
  const request = await f.store.ask(f.paperId, f.annotation.id, { text: "Explain", responseSelections: [quote(f, "flow table", "More detail.")] });
  await f.store.removeQuestion(f.paperId, f.sourceRequest.id);
  await f.store.cancel(f.paperId, request.id);
  const retry = await f.store.retry(f.paperId, request.id);
  assert.deepEqual(retry.responseSelections, request.responseSelections);
  const doc = await f.store.read(f.paperId);
  assert.deepEqual(doc.annotations[0].threads[0].messages.find((message) => message.id === retry.userMessageId).responseSelections, retry.responseSelections);
  const packet = await requestPacket(f.store, f.paperId, retry.id);
  assert.match(packet.prompt, /flow table/);
  assert.match(packet.prompt, /More detail/);
  await f.store.reply(f.paperId, retry.id, "Answer about that selection.");
  const other = await f.store.annotate(f.paperId, textAnnotation);
  const combined = await f.store.combineAnnotations(f.paperId, { annotationIds: [other.id, f.annotation.id] });
  const saved = await f.store.read(f.paperId);
  assert.equal(saved.requests.find((item) => item.id === retry.id).annotationId, combined.id);
  assert.match(exportMarkdown(saved), /More detail/);
});

test("Codex and Claude receive quoted passages and comments only after a submitted question", async (t) => {
  const f = await answered(t);
  const fake = path.join(f.directory, "quoted-agent.cjs");
  await writeFile(fake, `let input = "";
process.stdin.on("data", chunk => { input += chunk; });
process.stdin.on("end", () => {
  const codex = process.argv.includes("exec");
  const prompt = codex ? input : JSON.parse(input).message.content.find(item => item.type === "text").text;
  if (!prompt.includes("flow table") || !prompt.includes("Please explain this selected rule.") || !prompt.includes("Response selection 1")) process.exit(2);
  const text = (codex ? "Codex" : "Claude") + " received the selected response and its comment.";
  console.log(JSON.stringify(codex ? { type: "item.completed", item: { type: "agent_message", text } } : { type: "result", is_error: false, result: text }));
});`);
  let calls = 0;
  const service = await startServer({ home: f.store.home, port: 0, agentOptions: { spawnProcess: (_command, args, options) => {
    calls++;
    return spawn(process.execPath, [fake, ...args], options);
  } } });
  t.after(() => service.close());
  await fetch(`${service.url}/api/papers/${f.paperId}`);
  assert.equal(calls, 0);
  for (const provider of ["codex", "claude"]) {
    const response = await fetch(`${service.url}/api/papers/${f.paperId}/annotations/${f.annotation.id}/ask`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Explain this.", provider, responseSelections: [quote(f, "flow table", "Please explain this selected rule.")] }) });
    assert.equal(response.status, 202);
    const request = await response.json();
    const finished = await waitUntil(async () => {
      const doc = await f.store.read(f.paperId);
      const current = doc.requests.find((item) => item.id === request.id);
      return current.status === "complete" && doc.annotations[0].threads[0].messages.find((item) => item.id === request.messageId);
    });
    assert.match(finished.text, /received the selected response and its comment/);
  }
  assert.equal(calls, 2);
});

test("closing a server during a delayed library update does not reopen sidecar watchers", async (t) => {
  const f = await setup(t);
  const source = `import {startServer} from './server/app.js';
const service = await startServer({home:process.argv[1],port:0});
const library = service.store.library.bind(service.store);
service.store.library = async () => { await new Promise(resolve => setTimeout(resolve,100)); return library(); };
await service.store.openPaper(process.argv[2]);
await service.close();`;
  await promisify(execFile)(process.execPath, ["--input-type=module", "-e", source, path.join(f.directory, "closing-home"), f.file], { cwd: process.cwd(), timeout: 8000 });
});
