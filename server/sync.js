import { createHash, randomUUID } from "node:crypto";
import {
  access,
  copyFile,
  mkdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import lockfile from "proper-lockfile";
import { z } from "zod";
import { atomicWrite, sidecarSchema } from "./store.js";
import { AppError } from "./schema.js";
import {
  GitHubRepository,
  PREFIX,
  MAX_FILE,
  blobHash,
  parseRepository,
} from "./github.js";

const encode = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const groupsSchema = z.array(
  z.object({
    id: z.string().regex(uuid),
    name: z.string().min(1).max(120),
    description: z.string().max(1000),
    paperIds: z.array(z.string().regex(uuid)),
    createdAt: z.string(),
    updatedAt: z.string().optional(),
  }),
);
const sameConfig = (a, b) =>
  a.repository === b.repository && (a.branch || "") === (b.branch || "");

export class LibrarySync {
  constructor(store, groups, { transport } = {}) {
    this.store = store;
    this.groups = groups;
    this.transport = transport;
    this.configFile = path.join(store.home, "sync-config.json");
    this.stateFile = path.join(store.home, "sync-state.json");
    this.planDir = path.join(store.home, "sync-plans");
  }
  async config() {
    try {
      return JSON.parse(await readFile(this.configFile, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }
  async configure(input) {
    const data = z
      .object({
        repository: z.string(),
        branch: z.string().max(200).default(""),
        authorEmail: z.string().email().optional(),
      })
      .parse(input);
    data.repository = parseRepository(data.repository);
    data.branch = data.branch.trim();
    if (
      data.branch &&
      (!/^[A-Za-z0-9][A-Za-z0-9_./-]*$/.test(data.branch) ||
        /\.\.|\/\/|\/$|\.lock(?:\/|$)/.test(data.branch))
    )
      throw new AppError("Invalid branch name.");
    await atomicWrite(this.configFile, data);
    return data;
  }
  async backend() {
    const config = await this.config();
    if (!config) throw new AppError("Choose a GitHub repository first.");
    return (
      this.transport || new GitHubRepository(config, { home: this.store.home })
    );
  }
  async state() {
    try {
      return JSON.parse(await readFile(this.stateFile, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return {};
      throw e;
    }
  }
  async localFiles() {
    const files = new Map();
    const labels = {};
    const blocked = [];
    for (const paper of await this.store.library()) {
      if (!uuid.test(paper.id))
        throw new AppError(
          "The library contains an unsupported paper identifier.",
        );
      const doc = await this.store.verifySource(paper.id);
      if (doc.requests.some((r) => ["queued", "running"].includes(r.status)))
        blocked.push(
          `${paper.title}: finish or cancel the pending answer before syncing.`,
        );
      const root = `${PREFIX}papers/${paper.id}/`;
      files.set(root + "paper.pdf", await readFile(paper.pdfPath));
      files.set(root + "annotations.json", encode(doc));
      labels[paper.id] = paper.title;
    }
    const groups = await this.groups.list();
    if (groups.length) files.set(`${PREFIX}groups.json`, encode(groups));
    else if ((await this.state()).files?.[`${PREFIX}groups.json`])
      files.set(`${PREFIX}groups.json`, encode([]));
    for (const [name, data] of files)
      if (data.length > MAX_FILE) blocked.push(`${name}: larger than 90 MiB.`);
    return { files, labels, blocked };
  }
  async remoteFiles(remote, snapshot) {
    const names = Object.keys(snapshot.files);
    if (
      names.length > 2000 ||
      names.reduce((sum, key) => sum + snapshot.files[key].size, 0) >
        500 * 1024 * 1024
    )
      throw new AppError(
        "The synced library exceeds 2,000 files or 500 MiB. Use a smaller repository.",
      );
    if (!names.length) return new Map();
    const marker = snapshot.files[`${PREFIX}format.json`];
    if (!marker)
      throw new AppError(
        "The repository contains paper data without a Paperbraid format marker.",
      );
    const format = JSON.parse((await remote.blob(marker.sha)).toString());
    if (format.format !== "paperbraid" || format.version !== 1)
      throw new AppError("Unsupported Paperbraid repository format.");
    const files = new Map();
    for (const name of names.filter((n) => n !== `${PREFIX}format.json`))
      files.set(name, await remote.blob(snapshot.files[name].sha));
    this.validate(files);
    return files;
  }
  validate(files) {
    const ids = new Set();
    for (const name of files.keys())
      if (name.includes("/papers/")) ids.add(name.split("/")[2]);
    for (const id of ids) {
      if (!uuid.test(id))
        throw new AppError("Invalid synced paper identifier.");
      const root = `${PREFIX}papers/${id}/`;
      const pdf = files.get(root + "paper.pdf");
      const sidecar = files.get(root + "annotations.json");
      if (!pdf || !sidecar)
        throw new AppError(`Incomplete paper ${id} in the sync data.`);
      const parsed = sidecarSchema.safeParse(JSON.parse(sidecar.toString()));
      if (!parsed.success || parsed.data.document.id !== id)
        throw new AppError(`Invalid annotations for paper ${id}.`);
      if (
        parsed.data.document.sha256 !==
          createHash("sha256").update(pdf).digest("hex") ||
        !pdf.subarray(0, 1024).includes(Buffer.from("%PDF-"))
      )
        throw new AppError(`PDF fingerprint mismatch for ${id}.`);
      if (
        parsed.data.requests.some((r) =>
          ["queued", "running"].includes(r.status),
        )
      )
        throw new AppError(
          "Synced questions must be complete or cancelled. Pending agent work cannot be imported.",
        );
    }
    if (files.has(`${PREFIX}groups.json`)) {
      const groups = groupsSchema.parse(
        JSON.parse(files.get(`${PREFIX}groups.json`).toString()),
      );
      if (groups.some((g) => g.paperIds.some((id) => !ids.has(id))))
        throw new AppError("A synced folder refers to a missing paper.");
    }
  }
  async preview() {
    const config = await this.config();
    const remote = await this.backend();
    const snapshot = await remote.snapshot();
    const remoteFiles = await this.remoteFiles(remote, snapshot);
    const local = await this.localFiles();
    const prior = await this.state();
    const baseline = sameConfig(prior, config) ? prior.files || {} : {};
    const rows = [];
    const hashes = (files) =>
      Object.fromEntries(
        [...files].map(([name, bytes]) => [name, blobHash(bytes)]),
      );
    const localHashes = hashes(local.files);
    const remoteHashes = hashes(remoteFiles);
    for (const name of [
      ...new Set([...local.files.keys(), ...remoteFiles.keys()]),
    ].sort()) {
      const l = localHashes[name];
      const r = remoteHashes[name];
      const b = baseline[name];
      let action =
        l === r
          ? "unchanged"
          : !l
            ? "download"
            : !r
              ? "upload"
              : l === b
                ? "download"
                : r === b
                  ? "upload"
                  : "conflict";
      const id = name.split("/")[2];
      let title = local.labels[id];
      if (!title && name.includes("/papers/"))
        title = JSON.parse(
          remoteFiles.get(`${PREFIX}papers/${id}/annotations.json`).toString(),
        ).document.title;
      rows.push({
        path: name,
        title: title || "Folders",
        kind: name.endsWith(".pdf")
          ? "PDF"
          : name.endsWith("groups.json")
            ? "Folder membership"
            : "Annotations and chat history",
        action,
        size:
          local.files.get(name)?.length || remoteFiles.get(name)?.length || 0,
      });
    }
    const plan = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      config,
      head: snapshot.head,
      branch: snapshot.branch,
      private: snapshot.private,
      url: snapshot.url || `https://github.com/${config.repository}`,
      rows,
      blocked: local.blocked,
      localHashes,
      remoteHashes,
      summary: Object.fromEntries(
        ["upload", "download", "conflict", "unchanged"].map((action) => [
          action,
          rows.filter((r) => r.action === action).length,
        ]),
      ),
    };
    await mkdir(this.planDir, { recursive: true });
    await atomicWrite(path.join(this.planDir, plan.id + ".json"), plan);
    return plan;
  }
  async apply({ planId, confirmUpload = false, resolutions = {}, commitMessage }) {
    if (!uuid.test(planId || "")) throw new AppError("Preview the sync first.");
    if (commitMessage?.includes("\0"))
      throw new AppError("Remove null characters from the commit message.");
    const release = await lockfile.lock(this.configFile, { retries: 0 });
    const releases = [];
    try {
      const plan = JSON.parse(
        await readFile(path.join(this.planDir, planId + ".json"), "utf8"),
      );
      const config = await this.config();
      if (!sameConfig(config, plan.config))
        throw new AppError("The repository changed. Refresh the preview.", 409);
      if (Date.now() - Date.parse(plan.createdAt) > 30 * 60 * 1000)
        throw new AppError("This preview expired. Prepare a new preview.", 409);
      if (plan.blocked.length) throw new AppError(plan.blocked.join("\n"), 409);
      const remote = await this.backend();
      const snapshot = await remote.snapshot();
      if (snapshot.head !== plan.head || snapshot.branch !== plan.branch)
        throw new AppError(
          "The GitHub branch changed. Refresh the preview.",
          409,
        );
      const entries = await this.store.library();
      for (const file of [
        this.store.registryFile,
        this.groups.file,
        ...entries.map((e) => e.sidecarPath),
      ].sort())
        releases.push(await lockfile.lock(file, { retries: 0 }));
      const local = await this.localFiles();
      const localHashes = Object.fromEntries(
        [...local.files].map(([n, b]) => [n, blobHash(b)]),
      );
      if (
        JSON.stringify(Object.entries(localHashes).sort()) !==
        JSON.stringify(Object.entries(plan.localHashes).sort())
      )
        throw new AppError(
          "The local library changed. Refresh the preview before syncing.",
          409,
        );
      if (local.blocked.length)
        throw new AppError(local.blocked.join("\n"), 409);
      const remoteFiles = await this.remoteFiles(remote, snapshot);
      const merged = new Map(local.files);
      const uploads = new Map();
      const downloads = [];
      for (const row of plan.rows) {
        let action = row.action;
        if (action === "conflict") {
          if (!["local", "remote"].includes(resolutions[row.path]))
            throw new AppError(
              "Choose which version to keep for every conflict.",
              409,
            );
          action = resolutions[row.path] === "local" ? "upload" : "download";
        }
        if (action === "upload")
          uploads.set(row.path, local.files.get(row.path));
        if (action === "download") {
          merged.set(row.path, remoteFiles.get(row.path));
          downloads.push(row.path);
        }
      }
      this.validate(merged);
      if (uploads.size && !confirmUpload)
        throw new AppError(
          "Uploading creates a Git commit and publishes to GitHub. Confirm the reviewed uploads first.",
          403,
        );
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const stage = path.join(this.store.home, "sync-staging", plan.id);
      await mkdir(stage, { recursive: true });
      for (const [file, data] of merged)
        if (downloads.includes(file)) {
          const destination = path.join(stage, file);
          await mkdir(path.dirname(destination), { recursive: true });
          await writeFile(destination, data, { mode: 0o600 });
        }
      const changedIds = [
        ...new Set(
          downloads
            .filter((n) => n.includes("/papers/"))
            .map((n) => n.split("/")[2]),
        ),
      ];
      const updatedRegistry = [...entries];
      const writes = [];
      for (const id of changedIds) {
        const doc = JSON.parse(
          merged.get(`${PREFIX}papers/${id}/annotations.json`).toString(),
        );
        const existing = entries.find((e) => e.id === id);
        const pdfPath =
          existing?.pdfPath ||
          path.join(this.store.home, "papers", id, "paper.pdf");
        const sidecarPath =
          existing?.sidecarPath || `${pdfPath}.paperbraid.json`;
        if (
          existing &&
          doc.document.sha256 !== (await this.store.read(id)).document.sha256
        )
          throw new AppError(
            "A remote paper has different PDF bytes. Keep both papers as separate entries.",
            409,
          );
        await mkdir(path.dirname(pdfPath), { recursive: true });
        const backup = path.join(this.store.home, "sync-backups", stamp, id);
        await mkdir(backup, { recursive: true });
        if (await exists(sidecarPath))
          await copyFile(sidecarPath, path.join(backup, "annotations.json"));
        if (!existing)
          writes.push({
            file: pdfPath,
            data: merged.get(`${PREFIX}papers/${id}/paper.pdf`),
          });
        writes.push({ file: sidecarPath, data: encode(doc) });
        const entry = {
          id,
          sha256: doc.document.sha256,
          title: doc.document.title,
          pdfPath,
          sidecarPath,
          pageCount: doc.document.pageCount,
          openedAt: existing?.openedAt || new Date().toISOString(),
        };
        const index = updatedRegistry.findIndex((e) => e.id === id);
        if (index >= 0) updatedRegistry[index] = entry;
        else updatedRegistry.push(entry);
      }
      const commit = uploads.size
        ? await remote.publish(snapshot, uploads, commitMessage?.trim())
        : snapshot.head;
      for (const { file, data } of writes) {
        const temporary = `${file}.${plan.id}.sync`;
        await writeFile(temporary, data, { mode: 0o600 });
        await rename(temporary, file);
      }
      if (downloads.includes(`${PREFIX}groups.json`))
        await atomicWrite(
          this.groups.file,
          JSON.parse(merged.get(`${PREFIX}groups.json`).toString()),
          true,
        );
      if (changedIds.length)
        await atomicWrite(this.store.registryFile, updatedRegistry, true);
      const state = {
        ...config,
        head: commit,
        syncedAt: new Date().toISOString(),
        files: Object.fromEntries(
          [...merged].map(([file, bytes]) => [file, blobHash(bytes)]),
        ),
      };
      await atomicWrite(this.stateFile, state);
      this.store.emit("library");
      for (const id of changedIds) this.store.emit("change", id);
      return {
        uploaded: uploads.size,
        downloaded: downloads.length,
        commit,
        syncedAt: state.syncedAt,
        repository: config.repository,
      };
    } finally {
      for (const unlock of releases.reverse()) await unlock();
      await release();
    }
  }
  async status() {
    const config = await this.config();
    const state = await this.state();
    return {
      config,
      lastSync:
        config && sameConfig(config, state) ? state.syncedAt || null : null,
    };
  }
}
