import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { AppError } from "./schema.js";

export const PREFIX = ".paperbraid/";
export const MAX_FILE = 90 * 1024 * 1024;
export const blobHash = (data) =>
  createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
export const safeRemotePath = (name) =>
  /^\.paperbraid\/(?:format\.json|groups\.json|papers\/[a-f0-9-]{36}\/(?:paper\.pdf|annotations\.json))$/.test(
    name,
  );
export function parseRepository(value) {
  const normalized = String(value || "")
    .trim()
    .replace(/^https:\/\/github\.com\//, "")
    .replace(/\.git\/?$/, "")
    .replace(/\/$/, "");
  if (
    !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(normalized) ||
    normalized.endsWith("/..")
  )
    throw new AppError("Use a GitHub repository URL or owner/repository.");
  return normalized;
}

export class GitHubRepository {
  constructor(config, { home, remote } = {}) {
    this.config = config;
    this.remote = remote || `https://github.com/${parseRepository(config.repository)}.git`;
    this.directory = path.join(home, "sync-git", createHash("sha256").update(this.remote).digest("hex"));
  }
  async git(args, { input, env = {}, allowFailure = false } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn("git", ["-c", "gc.auto=0", "--git-dir", this.directory, ...args], {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env },
      });
      const chunks = [];
      let errors = "";
      let size = 0;
      const timer = setTimeout(() => child.kill(), 120000);
      timer.unref();
      child.on("error", (error) => { clearTimeout(timer); reject(new AppError(error.code === "ENOENT" ? "Install Git to sync papers." : error.message, 503)); });
      child.stdout.on("data", (chunk) => {
        size += chunk.length;
        if (size > 110 * 1024 * 1024) child.kill();
        else chunks.push(chunk);
      });
      child.stderr.on("data", (chunk) => { errors = (errors + chunk.toString()).slice(-4000); });
      child.stdin.on("error", () => {});
      child.stdin.end(input);
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(Buffer.concat(chunks));
        else if (allowFailure) resolve(null);
        else reject(new AppError(`Git sync failed. Check repository access using git, then refresh the preview. ${errors.trim() || "The command timed out."}`, 502));
      });
    });
  }
  async init() {
    await mkdir(this.directory, { recursive: true });
    await this.git(["init", "--bare", this.directory]);
  }
  async snapshot() {
    await this.init();
    const listing = (await this.git(["ls-remote", "--symref", this.remote, "HEAD", "refs/heads/*"])).toString();
    const branch = this.config.branch || listing.match(/^ref: refs\/heads\/(.+)\tHEAD$/m)?.[1] || "main";
    const refs = listing.split("\n").map((line) => line.split("\t"));
    const head = refs.find(([, ref]) => ref === `refs/heads/${branch}`)?.[0] || null;
    if (!head && refs.some(([, ref]) => ref?.startsWith("refs/heads/")))
      throw new AppError("The selected Git branch does not exist. Check the branch in sync settings.", 404);
    const snapshot = { head, tree: null, branch, private: null, files: {}, url: `https://github.com/${this.config.repository}` };
    if (!head) return snapshot;
    await this.git(["fetch", "--no-tags", "--no-write-fetch-head", "--depth=1", this.remote, head]);
    snapshot.tree = (await this.git(["rev-parse", `${head}^{tree}`])).toString().trim();
    const tree = (await this.git(["ls-tree", "-r", "-l", "-z", head])).toString();
    for (const record of tree.split("\0").filter(Boolean)) {
      const match = record.match(/^(\d+) (\w+) ([a-f0-9]{40}) +([\d-]+)\t(.+)$/s);
      if (!match) throw new AppError("Git returned an invalid tree.");
      const [, mode, type, sha, size, name] = match;
      if (!safeRemotePath(name)) continue;
      if (type !== "blob" || mode !== "100644") throw new AppError(`Unsupported repository entry: ${name}`);
      if (Number(size) > MAX_FILE) throw new AppError(`The file ${name} exceeds the 90 MiB sync limit.`);
      snapshot.files[name] = { sha, size: Number(size) };
    }
    return snapshot;
  }
  async blob(sha) {
    if (!/^[a-f0-9]{40}$/.test(sha)) throw new AppError("Invalid Git blob identifier.");
    const size = Number((await this.git(["cat-file", "-s", sha])).toString());
    if (!Number.isFinite(size) || size > MAX_FILE) throw new AppError("Unsupported or oversized Git file.");
    const bytes = await this.git(["cat-file", "blob", sha]);
    if (blobHash(bytes) !== sha) throw new AppError("A downloaded file failed its integrity check.");
    return bytes;
  }
  async publish(snapshot, changes, commitMessage) {
    const current = await this.snapshot();
    if (current.head !== snapshot.head || current.branch !== snapshot.branch)
      throw new AppError("The GitHub branch changed. Refresh the preview before syncing.", 409);
    const name = (await this.git(["config", "--get", "user.name"], { allowFailure: true }))?.toString().trim();
    const email = this.config.authorEmail || (await this.git(["config", "--get", "user.email"], { allowFailure: true }))?.toString().trim();
    if (!name || !email) throw new AppError("Set your Git user.name and user.email before uploading. Paperbraid uses your Git identity for sync commits.");
    const index = path.join(this.directory, `index-${randomUUID()}`);
    const env = {
      GIT_INDEX_FILE: index,
      GIT_AUTHOR_NAME: name, GIT_COMMITTER_NAME: name,
      GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email,
    };
    try {
      await this.git(["read-tree", snapshot.tree || "--empty"], { env });
      const entries = new Map(changes);
      if (!snapshot.files[`${PREFIX}format.json`]) entries.set(`${PREFIX}format.json`, Buffer.from(JSON.stringify({ format: "paperbraid", version: 1 }, null, 2) + "\n"));
      for (const [name, bytes] of entries) {
        if (!safeRemotePath(name) || bytes.length > MAX_FILE) throw new AppError("Invalid sync file.");
        const sha = (await this.git(["hash-object", "-w", "--stdin"], { input: bytes })).toString().trim();
        await this.git(["update-index", "--add", "--cacheinfo", `100644,${sha},${name}`], { env });
      }
      const tree = (await this.git(["write-tree"], { env })).toString().trim();
      const commit = (await this.git(["-c", "commit.gpgSign=false", "commit-tree", tree, ...(snapshot.head ? ["-p", snapshot.head] : [])], {
        input: (commitMessage || "Sync Paperbraid papers and discussions") + "\n", env,
      })).toString().trim();
      await this.git(["push", this.remote, `${commit}:refs/heads/${snapshot.branch}`]);
      return commit;
    } finally { await rm(index, { force: true }); }
  }
}
