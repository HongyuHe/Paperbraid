import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, open, readFile, readdir, realpath, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import { AppError } from "./schema.js";
import { paperLocationHref } from "../shared/paper-links.js";

function missing(error) {
  if (error.code !== "ENOENT") throw error;
  return null;
}

function conflict(message) {
  return new AppError(message, 409);
}

async function syncCopies(home, id) {
  const copies = [];
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return copies;
  const root = await realpath(home);
  for (const name of ["sync-backups", "sync-staging"]) {
    const directory = path.join(root, name);
    const entries = await readdir(directory, { withFileTypes: true }).catch(missing);
    for (const batch of entries || []) {
      if (!batch.isDirectory()) continue;
      const folder = name === "sync-backups"
        ? path.join(directory, batch.name, id)
        : path.join(directory, batch.name, ".paperbraid", "papers", id);
      const physical = await realpath(folder).catch(missing);
      if (!physical) continue;
      if (physical !== folder) throw conflict("A local sync copy points outside its original folder. Review it before deleting.");
      copies.push(path.join(folder, "annotations.json"));
      if (name === "sync-staging") copies.push(path.join(folder, "paper.pdf"));
    }
  }
  return copies;
}

async function cacheHeader(file) {
  const info = await lstat(file).catch(missing);
  if (!info?.isFile()) return "";
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(16384);
    const { bytesRead } = await handle.read(buffer);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function cachedRequests(home, entry, requestIds) {
  const root = path.join(await realpath(home), "requests");
  const info = await lstat(root).catch(missing);
  if (!info) return [];
  if (!info.isDirectory()) throw conflict("The request cache is no longer a directory. Review it before deleting.");
  const folders = [];
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const dir = path.join(root, item.name);
    const owner = (await cacheHeader(path.join(dir, "paper-id"))).trim();
    if (owner) {
      if (owner === entry.id) folders.push(dir);
      continue;
    }
    if (requestIds.has(item.name)) {
      folders.push(dir);
      continue;
    }
    // Older packets can outlive the question that created them.
    const [intro, paper, links] = (await cacheHeader(path.join(dir, "prompt.md"))).split("\n\n---\n\n", 3);
    if (intro.startsWith("You are discussing an academic paper") &&
        paper?.includes("\nPDF: " + entry.pdfPath + "\nSelections: ") &&
        links?.startsWith("Paperbraid links:") && links.includes(paperLocationHref(entry.id, { page: "PAGE" }))) {
      folders.push(dir);
    }
  }
  return folders;
}

export async function deletePaperFiles(home, entry, library) {
  const { id, pdfPath, sidecarPath } = entry;
  const sidecars = ["paperbraid", "paperpie", "paperchat"].map((name) => pdfPath + "." + name + ".json");
  if (!path.isAbsolute(pdfPath) || path.extname(pdfPath).toLowerCase() !== ".pdf" || !sidecars.includes(sidecarPath)) {
    throw conflict("The registered PDF and annotation paths do not match. Review them before deleting.");
  }
  const otherPaths = new Set(library.filter((paper) => paper.id !== id).flatMap((paper) => [paper.pdfPath, paper.sidecarPath]));
  const candidates = new Set([
    ...await syncCopies(home, id),
    ...sidecars.flatMap((file) => [file + ".bak", file + ".before-paperbraid.bak", file]),
  ]);
  candidates.delete(sidecarPath);
  candidates.add(pdfPath);
  candidates.add(sidecarPath);

  const files = [];
  const annotations = new Set();
  const requestIds = new Set();
  let hash = entry.sha256;
  for (const file of candidates) {
    const info = await lstat(file).catch(missing);
    if (!info) continue;
    if (otherPaths.has(file)) throw conflict("Another library entry uses this file. Remove the duplicate library entry before deleting the files.");
    if (!info.isFile()) throw conflict("Expected a regular file at " + file + ". Review it before deleting.");
    if (!file.toLowerCase().endsWith(".pdf")) {
      let content;
      try { content = JSON.parse(await readFile(file, "utf8")); }
      catch { throw conflict("Could not verify the annotation file at " + file + ". Review it before deleting."); }
      if (content.document?.id !== id) {
        if (file === sidecarPath) throw conflict("The annotation file now belongs to another paper. Its files have been preserved.");
        continue;
      }
      if (hash && hash !== content.document.sha256) throw conflict("The saved paper fingerprints disagree. Its files have been preserved.");
      hash = content.document.sha256;
      for (const annotation of content.annotations || []) annotations.add(annotation.id);
      for (const request of content.requests || []) requestIds.add(request.id);
    }
    files.push({ file, info });
  }
  for (const { file } of files) {
    await access(path.dirname(file), constants.W_OK | constants.X_OK);
    if (!file.toLowerCase().endsWith(".pdf")) continue;
    const actual = createHash("sha256").update(await readFile(file)).digest("hex");
    if (!hash || hash !== actual) throw conflict("The PDF no longer matches the registered paper. Its files have been preserved.");
  }
  const packets = await cachedRequests(home, entry, requestIds);
  for (const folder of packets) {
    for (const name of await readdir(folder)) {
      if (/^(?:prompt\.md|paper-id|region(?:-\d+)?\.png|lookup-[a-f0-9-]{36}\.json)$/.test(name))
        await unlink(path.join(folder, name)).catch(missing);
    }
    await rmdir(folder).catch((error) => {
      if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
    });
  }
  for (const { file, info } of files) {
    const current = await lstat(file).catch(missing);
    if (!current) continue;
    if (current.ino !== info.ino || current.dev !== info.dev || current.size !== info.size || current.mtimeMs !== info.mtimeMs) {
      throw conflict("A file changed during deletion. Review the paper before trying again.");
    }
    await unlink(file);
  }
  return [...annotations];
}
