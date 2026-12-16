import { EventEmitter } from "node:events";
import { isDeepStrictEqual } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import {
  access,
  copyFile,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import lockfile from "proper-lockfile";
import { z } from "zod";
import {
  AppError,
  colorSchema,
  annotationSchema,
  selectionSchema,
  rectSchema,
  messageSchema,
  outlineSchema,
  providerSchema,
  savedResponseSelectionSchema,
} from "./schema.js";
import { snapshotResponseSelections } from "./response-selections.js";
import { MAX_RESPONSE_SELECTIONS } from "../shared/response-selections.js";
import { defaultHome, migrateLibrary, migrateSidecar } from "./migration.js";
import { enrichAnchor, forgetPdf, loadPaper } from "./pdf.js";
import { mergeBibliography } from "./bibliography.js";
import { deletePaperFiles } from "./delete-paper-files.js";
import { checkDuplicate, withImportLock } from "./imports.js";
import {
  annotationParts,
  MAX_ANNOTATION_PARTS,
} from "../shared/annotations.js";

const now = () => new Date().toISOString();
const id = () => randomUUID();
const busy = (r) => r.status === "queued" || r.status === "running";

function sortablePublicationDate(bibliography) {
  const yearText = String(bibliography?.year ?? "");
  const savedYear = /^(?!0000)\d{4}$/.test(yearText) ? yearText : null;
  const value = bibliography?.publicationDate;
  const parts = typeof value === "string"
    ? value.trim().match(/^((?!0000)\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?(?=$|[T\s])/)
    : null;
  if (!parts || (savedYear && savedYear !== parts[1])) return savedYear;
  const [, year, month, day] = parts;
  if (!(Number(month) >= 1 && Number(month) <= 12)) return year;
  const yearMonth = `${year}-${month.padStart(2, "0")}`;
  if (!Number(day)) return yearMonth;
  const date = `${yearMonth}-${day.padStart(2, "0")}`;
  const parsed = Date.parse(date);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().startsWith(date)
    ? date
    : yearMonth;
}

export const sidecarSchema = z
  .object({
    schemaVersion: z.literal(1),
    revision: z.number().int().nonnegative(),
    document: z
      .object({
        id: z.string(),
        sha256: z.string().length(64),
        filename: z.string(),
        title: z.string(),
        pageCount: z.number().int().positive(),
      })
      .passthrough(),
    annotations: z.array(
      z
        .object({
          id: z.string(),
          kind: z.enum(["text", "region"]),
          anchor: z
            .object({
              page: z.number(),
              rects: z.array(
                z.object({
                  x: z.number(),
                  y: z.number(),
                  width: z.number(),
                  height: z.number(),
                }),
              ),
            })
            .passthrough(),
          parts: z
            .array(
              z
                .object({
                  id: z.string().uuid(),
                  kind: z.enum(["text", "region"]),
                  anchor: z
                    .object({
                      page: z.number().int().positive(),
                      rects: z.array(rectSchema).min(1),
                    })
                    .passthrough(),
                  context: z.object({}).passthrough(),
                })
                .passthrough(),
            )
            .min(1)
            .max(MAX_ANNOTATION_PARTS)
            .optional(),
          threads: z.array(
            z
              .object({
                id: z.string(),
                messages: z.array(
                  z
                    .object({
                      id: z.string(),
                      role: z.enum(["user", "assistant"]),
                      text: z.string(),
                      responseSelections: z.array(savedResponseSelectionSchema).max(MAX_RESPONSE_SELECTIONS).optional(),
                    })
                    .passthrough(),
                ),
              })
              .passthrough(),
          ),
          activeThreadId: z.string(),
        })
        .passthrough(),
    ),
    requests: z.array(
      z
        .object({
          id: z.string(),
          annotationId: z.string(),
          threadId: z.string(),
          status: z.enum([
            "queued",
            "running",
            "complete",
            "failed",
            "cancelled",
          ]),
          provider: providerSchema,
          responseSelections: z.array(savedResponseSelectionSchema).max(MAX_RESPONSE_SELECTIONS).optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export async function atomicWrite(file, value, backup = false) {
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(value, null, 2) + "\n");
    await handle.sync();
  } finally {
    await handle.close();
  }
  if (backup)
    await copyFile(file, `${file}.bak`).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  await rename(temp, file);
  if (process.platform === "win32") return;
  const directory = await open(path.dirname(file), "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

export class Store extends EventEmitter {
  #libraryMetadata = new Map();

  constructor({ home = defaultHome() } = {}) {
    super();
    this.home = path.resolve(home);
    this.registryFile = path.join(this.home, "library.json");
  }
  async init() {
    await migrateLibrary(this.home);
    await writeFile(this.registryFile, "[]\n", {
      flag: "wx",
      mode: 0o600,
    }).catch((e) => {
      if (e.code !== "EEXIST") throw e;
    });
    return this;
  }
  async library() {
    return JSON.parse(await readFile(this.registryFile, "utf8"));
  }
  async librarySummaries() {
    const papers = await this.library();
    const ids = new Set(papers.map((paper) => paper.id));
    for (const id of this.#libraryMetadata.keys()) {
      if (!ids.has(id)) this.#libraryMetadata.delete(id);
    }
    return Promise.all(papers.map(async (paper) => {
      const metadata = await this.libraryMetadata(paper);
      return {
        ...paper,
        addedAt: metadata?.addedAt ?? null,
        publicationDate: metadata?.publicationDate ?? null,
      };
    }));
  }
  async libraryMetadata(paper) {
    try {
      const { ino, mtimeMs, size } = await stat(paper.sidecarPath);
      const version = `${paper.sidecarPath}:${ino}:${mtimeMs}:${size}`;
      const cached = this.#libraryMetadata.get(paper.id);
      if (cached?.version === version) return cached.metadata;
      const doc = await this.readPath(paper.sidecarPath);
      if (doc.document.id !== paper.id) return null;
      const { title, originalTitle, sha256, bibliography } = doc.document;
      const createdAt = typeof doc.createdAt === "string" ? Date.parse(doc.createdAt) : NaN;
      const metadata = {
        title, originalTitle, sha256,
        bibliography: { title: bibliography?.title, doi: bibliography?.doi },
        addedAt: Number.isFinite(createdAt) ? new Date(createdAt).toISOString() : null,
        publicationDate: sortablePublicationDate(bibliography),
      };
      this.#libraryMetadata.set(paper.id, { version, metadata });
      return metadata;
    } catch {
      return null;
    }
  }
  async entry(paperId) {
    const entry = (await this.library()).find((p) => p.id === paperId);
    if (!entry) throw new AppError("Paper not found. Open the PDF first.", 404);
    return entry;
  }
  async register(entry) {
    const release = await lockfile.lock(this.registryFile, {
      retries: { retries: 30, minTimeout: 20, maxTimeout: 100 },
    });
    try {
      await access(entry.pdfPath);
      const current = await this.readPath(entry.sidecarPath);
      if (current.document.id !== entry.id)
        throw new AppError("The paper changed while opening. Open it again.", 409);
      entry.sha256 = current.document.sha256;
      const library = await this.library();
      const index = library.findIndex((p) => p.id === entry.id);
      if (index >= 0) library[index] = entry;
      else library.unshift(entry);
      await atomicWrite(this.registryFile, library);
    } finally {
      await release();
    }
    this.emit("library");
  }
  async removePaper(paperId, { permanent = false, expectedPdfPath, removeMemberships } = {}) {
    let removed;
    const release = await lockfile.lock(this.registryFile, {
      retries: { retries: 30, minTimeout: 20, maxTimeout: 100 },
    });
    try {
      const library = await this.library();
      const entry = library.find((paper) => paper.id === paperId);
      if (!entry) throw new AppError("Paper not found.", 404);
      if (permanent && expectedPdfPath && expectedPdfPath !== entry.pdfPath)
        throw new AppError("The PDF moved. Reopen the delete dialog to confirm its new path.", 409);
      const releaseSidecar = await lockfile.lock(entry.sidecarPath, {
        realpath: false,
        retries: { retries: 40, minTimeout: 20, maxTimeout: 100 },
      }).catch((error) => {
        if (permanent && error.code === "ENOENT") return async () => {};
        throw error;
      });
      try {
        if (permanent) {
          const annotationIds = await deletePaperFiles(this.home, entry, library);
          removed = { permanent: true, annotationIds };
          await forgetPdf(entry.pdfPath);
        } else {
          const doc = await this.readPath(entry.sidecarPath).catch((error) => {
            if (error.code !== "ENOENT") throw error;
            return null;
          });
          if (doc?.requests.some(busy)) {
            for (const annotation of doc.annotations)
              this.cancelInDoc(doc, annotation.id, "Paper removed from the library.");
            doc.revision++;
            doc.updatedAt = now();
            await atomicWrite(entry.sidecarPath, doc, true);
          }
        }
        await removeMemberships?.(paperId);
        await atomicWrite(
          this.registryFile,
          library.filter((paper) => paper.id !== paperId),
        );
      } finally {
        await releaseSidecar();
      }
    } finally {
      await release();
    }
    this.emit("paper-removed", paperId, removed);
    this.emit("library");
    return removed;
  }
  async renamePaper(paperId, input) {
    const title = z.string().trim().min(1).max(500).parse(input);
    const release = await lockfile.lock(this.registryFile, {
      retries: { retries: 30, minTimeout: 20, maxTimeout: 100 },
    });
    let renamed;
    try {
      const library = await this.library();
      const entry = library.find((paper) => paper.id === paperId);
      if (!entry) throw new AppError("Paper not found.", 404);
      const releaseSidecar = await lockfile.lock(entry.sidecarPath, {
        realpath: false,
        retries: { retries: 40, minTimeout: 20, maxTimeout: 100 },
      });
      try {
        const doc = await this.readPath(entry.sidecarPath);
        doc.document.originalTitle ||= doc.document.title;
        doc.document.title = title;
        doc.document.titleEdited = true;
        doc.revision++;
        doc.updatedAt = now();
        await atomicWrite(entry.sidecarPath, doc, true);
        entry.title = title;
        await atomicWrite(this.registryFile, library);
        renamed = entry;
      } finally {
        await releaseSidecar();
      }
    } finally {
      await release();
    }
    this.emit("change", paperId);
    this.emit("library");
    return renamed;
  }
  async openPaper(input, metadata = {}, review) {
    let pdfPath;
    try {
      pdfPath = await realpath(path.resolve(input));
    } catch {
      throw new AppError(
        "PDF not found. Enter an existing local PDF path.",
        404,
      );
    }
    if (
      !(await stat(pdfPath)).isFile() ||
      path.extname(pdfPath).toLowerCase() !== ".pdf"
    )
      throw new AppError("Choose a PDF file.");
    const sha256 = createHash("sha256")
      .update(await readFile(pdfPath))
      .digest("hex");
    const paper = await loadPaper(pdfPath);
    const fields = mergeBibliography(metadata.bibliography, paper.bibliography);
    if (Object.keys(fields).length) metadata = { ...metadata, bibliography: fields };
    const open = () => this.#openFile(pdfPath, paper, sha256, metadata);
    if (!review) return open();
    return withImportLock(this, async () => {
      await checkDuplicate(this, {
        pdfPath, sha256, title: metadata.title || paper.title, originalTitle: paper.title,
        bibliography: metadata.bibliography, zotero: metadata.zotero,
      }, review.confirmation);
      return open();
    });
  }
  async #openFile(pdfPath, paper, sha256, metadata) {
    const sidecarPath = await migrateSidecar(pdfPath);
    let document;
    try {
      document = await this.readPath(sidecarPath);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      const release = await lockfile.lock(sidecarPath, {
        realpath: false,
        retries: { retries: 20, minTimeout: 25, maxTimeout: 100 },
      });
      try {
        try {
          document = await this.readPath(sidecarPath);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          await access(pdfPath);
          document = {
            schemaVersion: 1,
            revision: 0,
            document: {
              id: id(),
              sha256,
              filename: path.basename(pdfPath),
              title: metadata.title || paper.title,
              pageCount: paper.pageCount,
              ...(metadata.bibliography ? { bibliography: metadata.bibliography } : {}),
              ...(metadata.zotero ? { zotero: metadata.zotero } : {}),
            },
            createdAt: now(),
            updatedAt: now(),
            annotations: [],
            requests: [],
            customOutline: null,
          };
          await atomicWrite(sidecarPath, document);
        }
      } finally {
        await release();
      }
    }
    if (document.document.sha256 !== sha256)
      throw new AppError(
        "The PDF has changed since these annotations were saved. Keep the original PDF with its sidecar, or move the sidecar aside before opening a revised paper.",
        409,
      );
    await this.register({
      id: document.document.id,
      title: document.document.title,
      pdfPath,
      sidecarPath,
      pageCount: paper.pageCount,
      openedAt: now(),
      ...(metadata.zotero ? { zotero: metadata.zotero } : {}),
    });
    const bibliography = document.document.bibliography;
    if (metadata.bibliography && !isDeepStrictEqual(mergeBibliography(bibliography, metadata.bibliography), bibliography)) {
      await this.mutate(document.document.id, (current) => {
        current.document.bibliography = mergeBibliography(current.document.bibliography, metadata.bibliography);
      });
      document = await this.read(document.document.id);
    }
    if (
      metadata.zotero &&
      (JSON.stringify(document.document.zotero) !==
        JSON.stringify(metadata.zotero) ||
        (metadata.title && !document.document.titleEdited && document.document.title !== metadata.title))
    ) {
      await this.mutate(document.document.id, (current) => {
        current.document.zotero = metadata.zotero;
        if (metadata.title && !current.document.titleEdited)
          current.document.title = metadata.title;
      });
      document = await this.read(document.document.id);
      await this.register({
        ...(await this.entry(document.document.id)),
        title: document.document.title,
        zotero: metadata.zotero,
      });
    }
    return {
      ...document,
      outline: document.customOutline || paper.outline,
      pdfPath,
      sidecarPath,
    };
  }
  async readPath(file) {
    let raw;
    try {
      raw = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") throw error;
      throw new AppError(
        `Cannot read sidecar ${file}. The existing file has been preserved; a previous valid version may be available at ${file}.bak.`,
        409,
      );
    }
    const result = sidecarSchema.safeParse(raw);
    if (!result.success)
      throw new AppError(
        `The sidecar is invalid or uses an unsupported version: ${file}. The existing file has been preserved.`,
        409,
      );
    return result.data;
  }
  async read(paperId) {
    return this.readPath((await this.entry(paperId)).sidecarPath);
  }
  async verifySource(paperId) {
    const entry = await this.entry(paperId);
    const doc = await this.read(paperId);
    const sha = createHash("sha256")
      .update(await readFile(entry.pdfPath))
      .digest("hex");
    if (sha !== doc.document.sha256)
      throw new AppError(
        "The PDF has changed since these annotations were saved. Keep the original PDF with its sidecar, or move the sidecar aside before opening a revised paper.",
        409,
      );
    return doc;
  }
  async detail(paperId) {
    const entry = await this.entry(paperId);
    const doc = await this.verifySource(paperId);
    const paper = await loadPaper(entry.pdfPath);
    return {
      ...doc,
      outline: doc.customOutline || paper.outline,
      pdfPath: entry.pdfPath,
      sidecarPath: entry.sidecarPath,
    };
  }
  async withPaperLock(paperId, fn) {
    const entry = await this.entry(paperId);
    const release = await lockfile.lock(entry.sidecarPath, {
      realpath: false,
      retries: { retries: 40, minTimeout: 20, maxTimeout: 100 },
    });
    try {
      const live = await this.entry(paperId);
      if (live.sidecarPath !== entry.sidecarPath) throw new AppError("The paper moved. Reopen it and try again.", 409);
      return await fn(entry);
    } finally {
      await release();
    }
  }
  async mutate(paperId, fn) {
    let publicationDateChanged = false;
    const result = await this.withPaperLock(paperId, async (entry) => {
      const doc = await this.readPath(entry.sidecarPath);
      const publicationDate = sortablePublicationDate(doc.document.bibliography);
      const value = await fn(doc);
      doc.revision++;
      doc.updatedAt = now();
      await atomicWrite(entry.sidecarPath, doc, true);
      publicationDateChanged = publicationDate !== sortablePublicationDate(doc.document.bibliography);
      return value;
    });
    this.emit("change", paperId);
    if (publicationDateChanged) this.emit("library");
    return result;
  }
  async annotate(paperId, input) {
    const parsed = annotationSchema.parse(input);
    if (parsed.submit && !parsed.note.trim())
      throw new AppError("Enter a question before asking an agent.");
    const parts = await this.prepareParts(paperId, parsed.parts || [parsed]);
    return this.mutate(paperId, (doc) => {
      const thread = {
        id: id(),
        version: 1,
        createdAt: now(),
        messages: [],
        partIds: parts.map((part) => part.id),
        sourceNote: parsed.note,
      };
      const annotation = {
        id: id(),
        kind: parts[0].kind,
        anchor: parts[0].anchor,
        context: parts[0].context,
        parts,
        color: parsed.color,
        note: parsed.note,
        version: 1,
        resolved: false,
        createdAt: now(),
        updatedAt: now(),
        activeThreadId: thread.id,
        threads: [thread],
      };
      doc.annotations.push(annotation);
      if (parsed.submit)
        this.enqueue(doc, annotation, {
          text: parsed.note,
          provider: parsed.provider,
          model: parsed.model,
        });
      return annotation;
    });
  }
  async prepareParts(paperId, selections) {
    const entry = await this.entry(paperId);
    const current = await this.verifySource(paperId);
    const parts = [];
    for (const selection of selections) {
      if (selection.kind === "text" && !selection.anchor.quote.exact.trim())
        throw new AppError(
          "Select text, or use a region for a figure or equation.",
        );
      parts.push({
        id: id(),
        kind: selection.kind,
        ...(await enrichAnchor(
          entry.pdfPath,
          selection.anchor,
          selection.kind,
          current.customOutline,
        )),
      });
    }
    return parts;
  }
  async appendParts(paperId, annotationId, input) {
    const parsed = z
      .object({
        parts: z.array(selectionSchema).min(1).max(MAX_ANNOTATION_PARTS),
        expectedVersion: z.number().int(),
        note: z.string().max(30000).optional(),
        color: colorSchema.optional(),
        submit: z.boolean().default(false),
        provider: providerSchema.default("manual"),
        model: z.string().max(150).optional(),
      })
      .parse(input);
    const added = await this.prepareParts(paperId, parsed.parts);
    return this.mutate(paperId, (doc) => {
      const annotation = findAnnotation(doc, annotationId);
      if (annotation.version !== parsed.expectedVersion)
        throw new AppError(
          "The annotation changed in another window. Reopen it before adding selections.",
          409,
        );
      const previous = annotationParts(annotation);
      if (previous.length + added.length > MAX_ANNOTATION_PARTS)
        throw new AppError(
          `An annotation can contain up to ${MAX_ANNOTATION_PARTS} selections.`,
        );
      for (const thread of annotation.threads) {
        thread.partIds ||= previous.map((part) => part.id);
        thread.sourceNote ??= annotation.note;
      }
      this.cancelInDoc(
        doc,
        annotationId,
        "Selections were added to the annotation.",
      );
      annotation.parts = [...previous, ...added];
      annotation.version++;
      annotation.note = parsed.note ?? annotation.note;
      annotation.color = parsed.color ?? annotation.color;
      annotation.updatedAt = now();
      const thread = {
        id: id(),
        version: annotation.version,
        createdAt: now(),
        messages: [],
        partIds: annotation.parts.map((part) => part.id),
        sourceNote: annotation.note,
      };
      annotation.threads.push(thread);
      annotation.activeThreadId = thread.id;
      if (parsed.submit) {
        if (!annotation.note.trim())
          throw new AppError("Enter a question before asking an agent.");
        this.enqueue(doc, annotation, {
          text: annotation.note,
          provider: parsed.provider,
          model: parsed.model,
        });
      }
      return annotation;
    });
  }
  async combineAnnotations(paperId, input) {
    const { annotationIds } = z
      .object({
        annotationIds: z.array(z.string()).min(2).max(MAX_ANNOTATION_PARTS),
      })
      .parse(input);
    if (new Set(annotationIds).size !== annotationIds.length)
      throw new AppError("Choose different annotations to combine.");
    await this.verifySource(paperId);
    return this.mutate(paperId, (doc) => {
      const sources = annotationIds.map((annotationId) =>
        findAnnotation(doc, annotationId),
      );
      const parts = sources.flatMap(annotationParts);
      if (parts.length > MAX_ANNOTATION_PARTS)
        throw new AppError(
          `An annotation can contain up to ${MAX_ANNOTATION_PARTS} selections.`,
        );
      const note = sources
        .map((source) => source.note)
        .filter(Boolean)
        .join("\n\n");
      const sourceNotes = sources.flatMap(
        (source) =>
          source.sourceNotes || [
            { annotationId: source.id, note: source.note },
          ],
      );
      if (note.length > 30000)
        throw new AppError(
          "The combined notes are too long. Shorten the notes before combining these annotations.",
        );
      const threads = [];
      for (const source of sources) {
        this.cancelInDoc(
          doc,
          source.id,
          "Annotations were combined into a new discussion.",
        );
        const partIds = annotationParts(source).map((part) => part.id);
        for (const thread of source.threads)
          threads.push({
            ...thread,
            partIds: thread.partIds || partIds,
            sourceNote: thread.sourceNote ?? source.note,
            sourceAnnotationId: thread.sourceAnnotationId || source.id,
            originalVersion: thread.originalVersion || thread.version,
            version: threads.length + 1,
          });
      }
      const target = sources[0];
      const current = {
        id: id(),
        version: threads.length + 1,
        createdAt: now(),
        messages: [],
        partIds: parts.map((part) => part.id),
        sourceNote: note,
      };
      target.parts = parts;
      target.note = note;
      target.sourceNotes = sourceNotes;
      target.threads = [...threads, current];
      target.activeThreadId = current.id;
      target.version = current.version;
      target.resolved = false;
      target.updatedAt = now();
      delete target.zotero;
      for (const request of doc.requests)
        if (annotationIds.includes(request.annotationId))
          request.annotationId = target.id;
      doc.annotations = doc.annotations.filter(
        (annotation) =>
          annotation.id === target.id || !annotationIds.includes(annotation.id),
      );
      return target;
    });
  }
  enqueue(doc, annotation, { text, provider = "manual", model, expectedThreadId, responseSelections = [] }) {
    if (expectedThreadId && expectedThreadId !== annotation.activeThreadId)
      throw new AppError("This thread changed in another window. Review the current thread before submitting.", 409);
    if (doc.requests.some((r) => r.annotationId === annotation.id && busy(r)))
      throw new AppError(
        "An answer is already pending for this annotation.",
        409,
      );
    const thread = annotation.threads.find(
      (t) => t.id === annotation.activeThreadId,
    );
    const selections = snapshotResponseSelections(annotation, responseSelections);
    const references = selections.length ? { responseSelections: selections } : {};
    const requestId = id();
    const user = {
      id: id(),
      role: "user",
      text: text?.trim() || "Please address my comments on the selected passages.",
      createdAt: now(),
      requestId,
      ...references,
    };
    const assistant = {
      id: id(),
      role: "assistant",
      text: "",
      createdAt: now(),
      requestId,
      provider,
      state: "queued",
    };
    thread.messages.push(user, assistant);
    const request = {
      id: requestId,
      annotationId: annotation.id,
      threadId: thread.id,
      question: user.text,
      ...references,
      userMessageId: user.id,
      messageId: assistant.id,
      status: "queued",
      provider,
      ...(model ? { model } : {}),
      createdAt: now(),
      updatedAt: now(),
    };
    doc.requests.push(request);
    return request;
  }
  async ask(paperId, annotationId, input) {
    const parsed = messageSchema.parse(input);
    return this.mutate(paperId, (doc) =>
      this.enqueue(doc, findAnnotation(doc, annotationId), parsed),
    );
  }
  async updateAnnotation(paperId, annotationId, input) {
    const parsed = z
      .object({
        note: z.string().max(30000).optional(),
        color: colorSchema.optional(),
        resolved: z.boolean().optional(),
        restart: z.boolean().optional(),
        submit: z.boolean().optional(),
        provider: providerSchema.optional(),
        model: z.string().max(150).optional(),
        expectedVersion: z.number().int().optional(),
      })
      .parse(input);
    return this.mutate(paperId, (doc) => {
      const annotation = findAnnotation(doc, annotationId);
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== annotation.version
      )
        throw new AppError(
          "The annotation changed in another window. Refresh it before editing.",
          409,
        );
      if (
        parsed.note !== undefined &&
        parsed.note !== annotation.note &&
        annotation.threads.some((t) => t.messages.length) &&
        !parsed.restart
      )
        throw new AppError(
          "Editing a question starts a fresh thread. Use restart to preserve the previous conversation.",
          409,
        );
      if (parsed.restart) {
        for (const thread of annotation.threads) {
          thread.partIds ||= annotationParts(annotation).map((part) => part.id);
          thread.sourceNote ??= annotation.note;
        }
        this.cancelInDoc(doc, annotationId, "Original annotation was edited.");
        annotation.version++;
        const thread = {
          id: id(),
          version: annotation.version,
          createdAt: now(),
          messages: [],
          partIds: annotationParts(annotation).map((part) => part.id),
          sourceNote: parsed.note ?? annotation.note,
        };
        annotation.threads.push(thread);
        annotation.activeThreadId = thread.id;
      }
      for (const key of ["note", "color", "resolved"])
        if (parsed[key] !== undefined) annotation[key] = parsed[key];
      annotation.updatedAt = now();
      if (parsed.submit) {
        if (!annotation.note.trim())
          throw new AppError("Enter a question first.");
        this.enqueue(doc, annotation, {
          text: annotation.note,
          provider: parsed.provider,
          model: parsed.model,
        });
      }
      return annotation;
    });
  }
  cancelInDoc(doc, annotationId, reason) {
    for (const request of doc.requests.filter(
      (r) => r.annotationId === annotationId && busy(r),
    )) {
      request.status = "cancelled";
      request.updatedAt = now();
      request.error = reason;
      const message = findMessage(doc, request);
      message.state = "cancelled";
      message.error = reason;
    }
  }
  async cancel(paperId, requestId) {
    return this.mutate(paperId, (doc) => {
      const request = findRequest(doc, requestId);
      if (!busy(request))
        throw new AppError("The request has already finished.", 409);
      request.status = "cancelled";
      request.updatedAt = now();
      findMessage(doc, request).state = "cancelled";
      return request;
    });
  }
  async removeQuestion(paperId, requestId) {
    return this.mutate(paperId, (doc) => {
      const request = findRequest(doc, requestId);
      const annotation = findAnnotation(doc, request.annotationId);
      const thread = annotation.threads.find(
        (thread) => thread.id === request.threadId,
      );
      thread.messages = thread.messages.filter(
        (message) =>
          message.id !== request.userMessageId &&
          message.id !== request.messageId,
      );
      doc.requests = doc.requests.filter((request) => request.id !== requestId);
      annotation.updatedAt = now();
    });
  }
  async remove(paperId, annotationId) {
    return this.mutate(paperId, (doc) => {
      findAnnotation(doc, annotationId);
      this.cancelInDoc(doc, annotationId, "Annotation deleted.");
      doc.annotations = doc.annotations.filter((a) => a.id !== annotationId);
      doc.requests = doc.requests.filter(
        (r) => r.annotationId !== annotationId,
      );
    });
  }
  async setOutline(paperId, input) {
    const outline = input === null ? null : outlineSchema.parse(input);
    const entry = await this.entry(paperId);
    return this.mutate(paperId, async (doc) => {
      if (outline?.some((e) => e.page > doc.document.pageCount))
        throw new AppError(
          "An outline entry refers to a page outside the paper.",
        );
      doc.customOutline =
        outline?.map((e) => ({ ...e, source: "Edited outline" })) || null;
      for (const a of doc.annotations) {
        const parts = annotationParts(a);
        for (const part of parts) {
          const enriched = await enrichAnchor(
            entry.pdfPath,
            part.anchor,
            "text",
            doc.customOutline,
          );
          part.context = enriched.context;
        }
        if (a.parts) a.parts = parts;
        a.context = parts[0].context;
      }
      return outline;
    });
  }
  async claimRequest(paperId, requestId) {
    return this.mutate(paperId, (doc) => {
      const request = findRequest(doc, requestId);
      if (request.status !== "queued") return false;
      request.status = "running";
      request.updatedAt = now();
      findMessage(doc, request).state = "running";
      return true;
    });
  }
  async requestStatus(paperId, requestId, status, { text, error } = {}) {
    return this.mutate(paperId, (doc) => {
      const request = findRequest(doc, requestId);
      if (!busy(request))
        throw new AppError(
          "This request has finished or was superseded. A late answer cannot replace the current thread.",
          409,
        );
      request.status = status;
      request.updatedAt = now();
      if (error) request.error = error;
      const message = findMessage(doc, request);
      message.state = status;
      if (text !== undefined) message.text = text;
      if (error) message.error = error;
      return request;
    });
  }
  async reply(paperId, requestId, text) {
    if (typeof text !== "string" || !text.trim() || text.length > 500000)
      throw new AppError(
        "An answer must contain between 1 and 500,000 characters.",
      );
    return this.requestStatus(paperId, requestId, "complete", {
      text: text.trim(),
    });
  }
  async retry(paperId, requestId) {
    return this.mutate(paperId, (doc) => {
      const old = findRequest(doc, requestId);
      if (!["failed", "cancelled"].includes(old.status))
        throw new AppError(
          "Only failed or cancelled requests can be retried.",
          409,
        );
      const annotation = findAnnotation(doc, old.annotationId);
      if (annotation.activeThreadId !== old.threadId)
        throw new AppError(
          "This thread has been superseded. Ask in the current thread.",
          409,
        );
      const thread = annotation.threads.find((t) => t.id === old.threadId);
      const request = {
        ...old,
        id: id(),
        status: "queued",
        createdAt: now(),
        updatedAt: now(),
      };
      delete request.error;
      request.messageId = id();
      request.userMessageId = id();
      thread.messages.push(
        {
          id: request.userMessageId,
          role: "user",
          text: request.question,
          createdAt: now(),
          requestId: request.id,
          ...(request.responseSelections?.length ? { responseSelections: request.responseSelections } : {}),
        },
        {
          id: request.messageId,
          role: "assistant",
          text: "",
          state: "queued",
          createdAt: now(),
          requestId: request.id,
          provider: request.provider,
        },
      );
      doc.requests.push(request);
      return request;
    });
  }
  async pending(paperId, provider) {
    const entries = paperId
      ? [await this.entry(paperId)]
      : await this.library();
    const requests = [];
    for (const entry of entries) {
      const doc = await this.readPath(entry.sidecarPath);
      for (const request of doc.requests.filter(
        (r) => busy(r) && (!provider || r.provider === provider),
      ))
        requests.push({ paperId: entry.id, ...request });
    }
    return requests.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}

export function findAnnotation(doc, annotationId) {
  const annotation = doc.annotations.find((a) => a.id === annotationId);
  if (!annotation) throw new AppError("Annotation not found.", 404);
  return annotation;
}
export function findRequest(doc, requestId) {
  const request = doc.requests.find((r) => r.id === requestId);
  if (!request) throw new AppError("Request not found.", 404);
  return request;
}
export function findMessage(doc, request) {
  return findAnnotation(doc, request.annotationId)
    .threads.find((t) => t.id === request.threadId)
    .messages.find((m) => m.id === request.messageId);
}
