import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, readdir, readFile, stat, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError } from "./schema.js";
import { importZoteroAnnotations } from "./zotero-annotations.js";

const run = promisify(execFile);
const helper = fileURLToPath(
  new URL("../scripts/zotero-index.py", import.meta.url),
);
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );

export class LocalZotero {
  constructor({ directory, userHome = os.homedir(), python = "python3" } = {}) {
    this.directory =
      directory ||
      process.env.PAPERBRAID_ZOTERO_DIR ||
      process.env.PAPERPIE_ZOTERO_DIR;
    this.userHome = userHome;
    this.python = python;
    this.cached = null;
  }
  async discover() {
    const candidates = [];
    let baseAttachmentPath =
      process.env.PAPERBRAID_ZOTERO_LINKED_DIR ||
      process.env.PAPERPIE_ZOTERO_LINKED_DIR;
    if (this.directory)
      candidates.push(
        path.resolve(this.directory.replace(/^~(?=\/|$)/, this.userHome)),
      );
    const profiles = path.join(
      this.userHome,
      "Library/Application Support/Zotero/Profiles",
    );
    for (const entry of await readdir(profiles, { withFileTypes: true }).catch(
      () => [],
    )) {
      if (!entry.isDirectory()) continue;
      const prefs = await readFile(
        path.join(profiles, entry.name, "prefs.js"),
        "utf8",
      ).catch(() => "");
      const readPreference = (key) => {
        const match = prefs.match(
          new RegExp(
            `user_pref\\("extensions\\.zotero\\.${key}",\\s*("(?:[^"\\\\]|\\\\.)*")\\)`,
          ),
        );
        try {
          return match ? JSON.parse(match[1]) : null;
        } catch {
          return null;
        }
      };
      const directory = readPreference("dataDir");
      if (directory) candidates.push(directory);
      baseAttachmentPath ||= readPreference("baseAttachmentPath");
    }
    candidates.push(path.join(this.userHome, "Zotero"));
    for (const directory of [...new Set(candidates)])
      if (await exists(path.join(directory, "storage")))
        return { directory: await realpath(directory), baseAttachmentPath };
    throw new AppError(
      "No local Zotero storage folder was found. Set PAPERBRAID_ZOTERO_DIR, or choose the Zotero API.",
      503,
    );
  }
  async inventory(fresh = false) {
    if (!fresh && this.cached && Date.now() - this.cached.time < 15000)
      return this.cached.value;
    const { directory, baseAttachmentPath } = await this.discover();
    let metadata;
    try {
      const { stdout } = await run(
        this.python,
        [helper, path.join(directory, "zotero.sqlite")],
        { timeout: 5000, maxBuffer: 25 * 1024 * 1024 },
      );
      metadata = JSON.parse(stdout);
    } catch {}
    const records = [];
    const hasIndex = Array.isArray(metadata?.attachments);
    if (hasIndex) {
      for (const a of metadata.attachments) {
        let file;
        if (a.path?.startsWith("storage:")) {
          const relative = a.path.slice(8);
          const base = path.join(directory, "storage", a.key);
          file = path.resolve(base, relative);
          if (!file.startsWith(base + path.sep)) continue;
        } else if (a.path?.startsWith("attachments:") && baseAttachmentPath)
          file = path.resolve(baseAttachmentPath, a.path.slice(12));
        else if (a.path && path.isAbsolute(a.path)) file = a.path;
        if (file && /\.pdf$/i.test(file) && (await exists(file)))
          records.push({
            ...a,
            file,
            filename: path.basename(file),
            title: a.title || path.basename(file, ".pdf"),
          });
      }
    } else {
      const storage = path.join(directory, "storage");
      for (const entry of await readdir(storage, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^[A-Z0-9]{8}$/.test(entry.name)) continue;
        const folder = path.join(storage, entry.name);
        for (const file of await readdir(folder, { withFileTypes: true })) {
          if (!file.isFile() || !/\.pdf$/i.test(file.name)) continue;
          records.push({
            key: entry.name,
            parentKey: entry.name,
            library: "users/0",
            file: path.join(folder, file.name),
            filename: file.name,
            title: file.name.replace(/\.pdf$/i, ""),
            year: "",
            authors: "",
          });
        }
      }
    }
    const value = {
      directory,
      records,
      libraries: hasIndex
        ? metadata.libraries
        : [{ id: "users/0", name: "Local PDF files" }],
      metadataAvailable: hasIndex,
      annotationsAvailable: Array.isArray(metadata?.annotations),
      annotations: metadata?.annotations || [],
      note: hasIndex
        ? "Reading Zotero metadata and attachments directly."
        : "Zotero’s database is busy. PDFs are read locally; Local files first uses the Zotero API for annotations. Local files only imports PDFs without annotations while the database is busy.",
    };
    this.cached = { time: Date.now(), value };
    return value;
  }
  async status() {
    const inventory = await this.inventory();
    return {
      source: "local",
      directory: inventory.directory,
      count: inventory.records.length,
      metadataAvailable: inventory.metadataAvailable,
      note: inventory.note,
    };
  }
  async libraries() {
    return (await this.inventory()).libraries;
  }
  async search(query = "", library = "users/0", start = 0) {
    const inventory = await this.inventory();
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const items = new Map();
    for (const r of inventory.records)
      if (r.library === library) {
        const haystack =
          `${r.title} ${r.authors} ${r.year} ${r.filename}`.toLowerCase();
        if (terms.every((term) => haystack.includes(term)))
          items.set(r.parentKey, {
            key: r.parentKey,
            title: r.title,
            type: "attachment",
            year: r.year,
            authors: r.authors,
            contentType: "application/pdf",
          });
      }
    const all = [...items.values()].sort((a, b) =>
      a.title.localeCompare(b.title),
    );
    const offset = Math.max(0, Number(start) || 0);
    return {
      items: all.slice(offset, offset + 100),
      total: all.length,
      start: offset,
      source: "local",
      note: inventory.note,
    };
  }
  async attachments(key, library = "users/0") {
    return (await this.inventory()).records
      .filter(
        (r) => r.library === library && (r.parentKey === key || r.key === key),
      )
      .map((r) => ({
        key: r.key,
        title: r.filename,
        filename: r.filename,
        parentTitle: r.title,
        parentKey: r.parentKey,
      }));
  }
  async import(store, key, library = "users/0", { annotationFallback, review } = {}) {
    const inventory = await this.inventory(true);
    const record = inventory.records.find(
      (r) => r.key === key && r.library === library,
    );
    if (!record)
      throw new AppError(
        "This PDF was not found in the local Zotero directory. Refresh or try the API.",
        404,
      );
    let items = inventory.annotations.filter(
      (a) => a.library === library && a.parentItem === key,
    );
    let source = "local";
    const warnings = [];
    if (!inventory.annotationsAvailable) {
      if (annotationFallback) {
        try {
          items = await annotationFallback.annotations(key, library);
          source = "api";
        } catch (error) {
          warnings.push(
            `The PDF was imported, but Zotero annotations could not be read: ${error.message} Re-import when Zotero is available.`,
          );
          source = "unavailable";
        }
      } else {
        source = "unavailable";
        warnings.push(
          "The PDF was imported without Zotero annotations because the local database could not supply them. Close Zotero and re-import, or choose Local files first to use its enabled API.",
        );
      }
    }
    const doc = await store.openPaper(record.file, {
      title: record.title,
      bibliography: record.bibliography,
      zotero: {
        library,
        attachmentKey: key,
        parentKey: record.parentKey,
        source: "local",
      },
    }, review);
    return importZoteroAnnotations(store, doc, items, {
      library,
      attachmentKey: key,
      source,
      warnings,
    });
  }
}
