import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AgentRunner, buildInvocation } from "../server/agents.js";
import { requestPacket } from "../server/context.js";
import { paperLocationHref } from "../shared/paper-links.js";
import { setup, textAnnotation, waitUntil } from "./helpers.js";

async function connect(t, config) {
  const client = new Client({ name: "test-reader", version: "1.0.0" });
  await client.connect(new StdioClientTransport(config));
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ["read_page", "search_paper"]);
  assert.ok(tools.every(({ annotations }) => annotations.readOnlyHint && !annotations.openWorldHint));
  return async (name, args, error = false) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    assert.equal(Boolean(result.isError), error, text);
    return text;
  };
}

function lookupConfig(provider, args) {
  if (provider === "claude") {
    assert.equal(args[args.indexOf("--tools") + 1], "");
    assert.ok(args.includes("--strict-mcp-config"));
    assert.ok(args.includes("mcp__paperbraid__search_paper"));
    assert.ok(args.includes("mcp__paperbraid__read_page"));
    const config = JSON.parse(args[args.indexOf("--mcp-config") + 1]);
    assert.deepEqual(Object.keys(config.mcpServers), ["paperbraid"]);
    return config.mcpServers.paperbraid;
  }
  assert.equal(args[args.indexOf("--sandbox") + 1], "read-only");
  assert.ok(args.includes("--ignore-user-config"));
  assert.ok(args.includes("features.shell_tool=false"));
  const config = args.find((arg) => arg.startsWith("mcp_servers="));
  const [, command, parameters] = config.match(/^mcp_servers=\{paperbraid=\{command=(.+),args=(\[.*\]),required=true\}\}$/);
  return { command: JSON.parse(command), args: JSON.parse(parameters) };
}

for (const provider of ["codex", "claude"]) {
  test(`${provider} can verify a claim on another page without adding the paper to the prompt`, async (t) => {
    const { store, file, paperId } = await setup(t);
    const note = "How does the discussion qualify the guarantee?";
    await store.annotate(paperId, { ...textAnnotation, note, submit: true, provider });
    const [request] = await store.pending(paperId);
    const packet = await requestPacket(store, paperId, request.id, { withLookup: true });
    assert.match(packet.prompt, /search_paper.*read_page/);
    assert.doesNotMatch(packet.prompt, /A proof is only as broad/);
    assert.ok(!packet.prompt.includes(file));
    assert.ok(!packet.prompt.includes(packet.lookupPath));
    if (process.platform !== "win32") assert.equal((await stat(packet.lookupPath)).mode & 0o077, 0);
    const snapshot = JSON.parse(await readFile(packet.lookupPath, "utf8"));
    assert.deepEqual(Object.keys(snapshot).sort(), ["pages", "paperId"]);
    assert.ok(!JSON.stringify(snapshot).includes(note));

    const { args } = buildInvocation(provider, packet);
    const call = await connect(t, lookupConfig(provider, args));
    const hits = await call("search_paper", { query: "  ONLY as   broad " });
    const link = paperLocationHref(paperId, { page: 2 });
    assert.ok(hits.includes(link));
    const page = await call("read_page", { page: 2 });
    assert.ok(page.includes(link));
    assert.match(page, /A proof is only as broad as the model it checks/);
    assert.doesNotMatch(page, /A packet follows a sequence/);
    assert.match(await call("search_paper", { query: note }), /No matches/);
    for (const input of [{ page: 0 }, { page: 4 }, { page: 1.1 }, { page: 1, path: file }, { page: 1, paperId: "other" }]) {
      await call("read_page", input, true);
    }
    await call("search_paper", { query: "  " }, true);
    await call("search_paper", { query: "proof", startPage: -1 }, true);
    await call("read_file", { path: file }, true);
  });
}

test("lookup returns bounded excerpts, continuation offsets and an explicit missing text result", async (t) => {
  const { directory, paperId } = await setup(t);
  const file = path.join(directory, "a paper's pages.json");
  const pages = ["", "x".repeat(16000) + "last sentence", ...Array(10).fill("A long multi-\npage proof")];
  await writeFile(file, JSON.stringify({ paperId, pages }));
  const call = await connect(t, { command: process.execPath, args: [path.resolve("server/paper-lookup.js"), file] });
  assert.match(await call("read_page", { page: 1 }), /no extracted text/);
  const first = await call("read_page", { page: 2 });
  assert.ok(first.length < 8500);
  assert.match(first, /offset=8000/);
  assert.match(await call("read_page", { page: 2, offset: 16000 }), /last sentence/);
  await call("read_page", { page: 2, offset: 17000 }, true);
  const results = await call("search_paper", { query: "multipage" });
  assert.match(results, /startPage=11/);
  assert.doesNotMatch(results, /PDF page 11/);
  const rest = await call("search_paper", { query: "multipage", startPage: 11 });
  assert.match(rest, /PDF page 12/);
  assert.doesNotMatch(rest, /PDF page 10/);
});

test("existing chats and public request packets do not create a full-text snapshot", async (t) => {
  const { store, paperId } = await setup(t);
  for (const provider of ["manual", "codex"]) {
    await store.annotate(paperId, { ...textAnnotation, provider, submit: true });
    const [request] = await store.pending(paperId, provider);
    const packet = await requestPacket(store, paperId, request.id);
    assert.equal(packet.lookupPath, undefined);
    assert.doesNotMatch(packet.prompt, /search_paper|A proof is only as broad/);
    assert.deepEqual((await readdir(path.dirname(packet.promptPath))).sort(), ["paper-id", "prompt.md"]);
  }
});

test("shutting down during a question removes the temporary text before returning", async (t) => {
  const { store, paperId } = await setup(t);
  const runner = new AgentRunner(store, {
    spawnProcess: (_, args, options) =>
      spawn(process.execPath, [path.resolve("tests/fake-agent.cjs"), ...args], options),
  });
  try {
    await store.annotate(paperId, { ...textAnnotation, note: "wait until cancelled", provider: "claude", submit: true });
    const [request] = await store.pending(paperId);
    const dir = path.join(store.home, "requests", request.id);
    await runner.pump();
    await waitUntil(() => runner.running.get(request.id)?.process?.pid);
    assert.ok((await readdir(dir)).some((name) => name.startsWith("lookup-")));
    await runner.close();
    assert.deepEqual((await readdir(dir)).sort(), ["paper-id", "prompt.md"]);
    assert.equal(runner.running.size, 0);
  } finally {
    await runner.close();
  }
});
