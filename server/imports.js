import { createHash } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import lockfile from "proper-lockfile";
import { normalizeText } from "../shared/geometry.js";
import { AppError } from "./schema.js";

function titleKey(title) {
  if (typeof title !== "string") return "";
  const normalized = normalizeText(title).toLowerCase().replace(/\.pdf$/, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
  return ["untitled", "untitledpaper", "untitleddocument", "pdf", "document"].includes(normalized)
    ? "" : normalized;
}

function titleKeys(paper) {
  return [paper.title, paper.originalTitle, paper.bibliography?.title]
    .map(titleKey).filter(Boolean);
}

function doiKey(doi) {
  if (typeof doi !== "string") return "";
  return doi.trim().toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, "");
}

export class DuplicatePaperError extends AppError {
  constructor(duplicate) {
    super(`“${duplicate.title}” is already in the library.`, 409);
    this.duplicate = duplicate;
  }
}

export async function withImportLock(store, operation) {
  const release = await lockfile.lock(path.join(store.home, "connector-import"), {
    realpath: false, retries: { retries: 100, minTimeout: 50, maxTimeout: 200 },
  });
  try {
    return await operation();
  } finally {
    await release();
  }
}

export async function checkDuplicate(store, incoming, confirmation) {
  const titles = new Set(titleKeys(incoming));
  const doi = doiKey(incoming.bibliography?.doi);
  let skipped = 0;
  let match;
  for (const entry of await store.library()) {
    const saved = await store.libraryMetadata(entry);
    const readable = Boolean(saved);
    if (!readable) skipped++;
    const paper = saved || entry;
    const sameLocation = incoming.pdfPath === entry.pdfPath;
    if (paper.sha256 === incoming.sha256) {
      if (sameLocation || !match || match.reason !== "file" || !match.readable)
        match = { entry, paper, readable, reason: "file", sameLocation };
      if (sameLocation || (readable && !incoming.pdfPath)) break;
    } else if (doi && doiKey(paper.bibliography?.doi) === doi && match?.reason !== "file") {
      match = { entry, paper, readable, reason: "doi" };
    } else if (!match && (titles.has(titleKey(entry.title)) || titleKeys(paper).some((title) => titles.has(title)))) {
      match = { entry, paper, readable, reason: "title" };
    }
  }
  if (!match) {
    if (confirmation) throw new AppError("The paper or library changed. Start the import again.", 409);
    return { skipped };
  }

  const { entry, paper, reason, readable, sameLocation } = match;
  const available = readable && await access(entry.pdfPath).then(() => true, () => false);
  const key = createHash("sha256").update(JSON.stringify([
    incoming.sha256, incoming.pdfPath, incoming.sourceUrl, incoming.pdfUrl, incoming.groupId,
    incoming.zotero?.library, incoming.zotero?.attachmentKey, [...titles], doi, reason,
    entry.id, entry.pdfPath, paper.title, paper.sha256, readable, available,
  ])).digest("hex");
  if (key !== confirmation) {
    throw new DuplicatePaperError({
      paperId: entry.id,
      title: paper.title,
      reason,
      sameLocation: Boolean(sameLocation),
      readable,
      available,
      confirmation: key,
    });
  }
  return { skipped, identical: reason === "file" && readable ? entry : null };
}
