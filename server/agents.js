import { spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import readline from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requestPacket } from "./context.js";

const lookupScript = fileURLToPath(new URL("./paper-lookup.js", import.meta.url));

export function buildInvocation(
  provider,
  packet,
  {
    codex = process.env.PAPERBRAID_CODEX_BIN ||
      process.env.PAPERPIE_CODEX_BIN ||
      "codex",
    claude = process.env.PAPERBRAID_CLAUDE_BIN ||
      process.env.PAPERPIE_CLAUDE_BIN ||
      "claude",
  } = {},
) {
  const lookup = packet.lookupPath && {
    command: process.execPath,
    args: [lookupScript, packet.lookupPath],
  };
  if (provider === "codex") {
    const args = [
      "exec",
      "--json",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "-c",
      'approval_policy="never"',
      "--ephemeral",
    ];
    if (lookup) {
      // Codex merges MCP overrides with user servers unless we isolate this run.
      args.push(
        "--ignore-user-config",
        "-c", "features.shell_tool=false",
        "-c", "features.view_image=false",
        "-c", "features.multi_agent=false",
        "-c", "features.image_generation=false",
        "-c", "features.apps=false",
        "-c", "features.plugins=false",
        "-c", 'web_search="disabled"',
        "-c", `mcp_servers={paperbraid={command=${JSON.stringify(lookup.command)},args=${JSON.stringify(lookup.args)},required=true}}`,
      );
    }
    if (packet.model) args.push("--model", packet.model);
    for (const image of packet.images) args.push("--image", image);
    args.push("-");
    return { command: codex, args, input: packet.prompt };
  }
  const args = [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--permission-mode",
    "dontAsk",
    "--tools",
    "",
    "--strict-mcp-config",
    "--mcp-config",
    JSON.stringify({ mcpServers: lookup ? { paperbraid: lookup } : {} }),
  ];
  if (lookup) {
    args.push("--allowedTools", "mcp__paperbraid__search_paper", "mcp__paperbraid__read_page");
  }
  if (packet.model) args.push("--model", packet.model);
  return { command: claude, args };
}

export class AgentRunner {
  constructor(store, { spawnProcess = spawn, timeout = 300000 } = {}) {
    this.store = store;
    this.spawnProcess = spawnProcess;
    this.timeout = timeout;
    this.running = new Map();
    this.pumping = false;
    this.closed = false;
    this.onChange = (paperId) => {
      for (const [requestId, job] of this.running)
        if (job.paperId === paperId)
          this.checkCancelled(paperId, requestId).catch(() => {});
    };
    this.onRemoved = (paperId) => {
      for (const [requestId, job] of this.running) {
        if (job.paperId !== paperId) continue;
        job.cancelled = true;
        this.stop(requestId);
      }
    };
    store.on("change", this.onChange);
    store.on("paper-removed", this.onRemoved);
  }
  async checkCancelled(paperId, requestId) {
    const request = (await this.store.read(paperId)).requests.find(
      (r) => r.id === requestId,
    );
    if (!request || request.status === "cancelled") {
      const job = this.running.get(requestId);
      if (job) job.cancelled = true;
      this.stop(requestId);
    }
  }
  async pump() {
    if (this.pumping || this.closed) return;
    this.pumping = true;
    try {
      const requests = (await this.store.pending()).filter(
        (r) => r.provider !== "manual" && r.status === "queued",
      );
      for (const request of requests) {
        if (this.closed || this.running.size >= 2) break;
        if (this.running.has(request.id)) continue;
        const job = { paperId: request.paperId, process: null };
        this.running.set(request.id, job);
        job.finished = this.run(request).finally(() => {
          this.running.delete(request.id);
          this.pump().catch(() => {});
        });
      }
    } finally {
      this.pumping = false;
    }
  }
  async run(request) {
    let process;
    let timer;
    let lookupPath;
    try {
      if (!(await this.store.claimRequest(request.paperId, request.id))) return;
      const packet = await requestPacket(
        this.store,
        request.paperId,
        request.id,
        { withLookup: true },
      );
      lookupPath = packet.lookupPath;
      if (this.closed || this.running.get(request.id)?.cancelled) return;
      const invocation = buildInvocation(request.provider, packet);
      process = this.spawnProcess(invocation.command, invocation.args, {
        cwd: path.dirname(packet.promptPath),
        stdio: ["pipe", "pipe", "pipe"],
        detached: globalThis.process.platform !== "win32",
        env: { ...globalThis.process.env, NO_COLOR: "1" },
      });
      this.running.get(request.id).process = process;
      let errorText = "";
      let answer = "";
      let protocolError = "";
      let outputSize = 0;
      process.stderr.on("data", (chunk) => {
        errorText = (errorText + chunk.toString()).slice(-16000);
      });
      let spawnError;
      const completion = new Promise((resolve, reject) => {
        process.once("error", reject);
        process.once("close", (code) => resolve(code));
      });
      completion.catch((error) => {
        spawnError = error;
      });
      let timedOut = false;
      timer = setTimeout(() => {
        timedOut = true;
        this.stop(request.id);
      }, this.timeout);
      timer.unref();
      process.stdin.on("error", () => {});
      if (request.provider === "claude") {
        const content = [{ type: "text", text: packet.prompt }];
        for (const image of packet.images)
          content.push({
            type: "image",
            source: {
              type: "base64",
              media_type: "image/png",
              data: (await readFile(image)).toString("base64"),
            },
          });
        process.stdin.end(
          JSON.stringify({ type: "user", message: { role: "user", content } }) +
            "\n",
        );
      } else process.stdin.end(invocation.input);
      const lines = readline.createInterface({
        input: process.stdout,
        crlfDelay: Infinity,
      });
      let lastSave = 0;
      for await (const line of lines) {
        outputSize += line.length;
        if (outputSize > 12000000) {
          protocolError = "The agent returned too much output.";
          this.stop(request.id);
          break;
        }
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (request.provider === "codex") {
          if (
            ["item.completed", "item.updated"].includes(event.type) &&
            event.item?.type === "agent_message"
          )
            answer = event.item.text || answer;
          if (event.type === "error" || event.type === "turn.failed")
            protocolError =
              event.message || event.error?.message || "Codex failed.";
        } else {
          if (event.type === "assistant")
            answer = (event.message?.content || [])
              .filter((c) => c.type === "text")
              .map((c) => c.text)
              .join("\n");
          if (event.type === "result") {
            if (event.is_error)
              protocolError =
                event.result ||
                event.errors?.join("\n") ||
                "Claude Code failed.";
            else answer = event.result || answer;
          }
        }
        if (answer && Date.now() - lastSave > 400) {
          lastSave = Date.now();
          await this.store.requestStatus(
            request.paperId,
            request.id,
            "running",
            { text: answer },
          );
        }
      }
      const code = await completion;
      if (spawnError) throw spawnError;
      if (timedOut)
        throw new Error(
          "The agent exceeded five minutes. You can retry the question.",
        );
      if (code !== 0 || protocolError || !answer.trim())
        throw new Error(
          protocolError ||
            errorText.trim() ||
            `The agent exited with code ${code} without an answer.`,
        );
      await this.store.reply(request.paperId, request.id, answer);
    } catch (error) {
      const hint =
        error.code === "ENOENT"
          ? `${request.provider === "codex" ? "Codex" : "Claude Code"} CLI was not found. Install it and sign in, then retry.`
          : error.message;
      await this.store
        .requestStatus(request.paperId, request.id, "failed", { error: hint })
        .catch(() => {});
    } finally {
      clearTimeout(timer);
      if (lookupPath) {
        await rm(lookupPath, { force: true }).catch((error) =>
          console.warn("Could not remove temporary paper text", error.message),
        );
      }
    }
  }
  stop(requestId) {
    const process = this.running.get(requestId)?.process;
    if (!process?.pid) return;
    try {
      if (globalThis.process.platform === "win32") process.kill("SIGTERM");
      else globalThis.process.kill(-process.pid, "SIGTERM");
    } catch {}
  }
  async close() {
    this.closed = true;
    this.store.off("change", this.onChange);
    this.store.off("paper-removed", this.onRemoved);
    const pending = [];
    for (const [requestId, job] of this.running) {
      pending.push(job.finished);
      this.stop(requestId);
      await this.store
        .requestStatus(job.paperId, requestId, "failed", {
          error:
            "Paperbraid stopped while the answer was running. Retry to continue.",
        })
        .catch(() => {});
    }
    await Promise.all(pending);
  }
}
