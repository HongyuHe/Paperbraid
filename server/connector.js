import express from "express";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { bibliographySchema } from "./citations.js";
import { AppError } from "./schema.js";
import { loadPaper, titleFromPdf } from "./pdf.js";
import { checkDuplicate, withImportLock } from "./imports.js";
import { isLocalUiRequest } from "./browser-access.js";
import { fetchFigsharePaper } from "./figshare.js";

const MAX_PDF = 100 * 1024 * 1024;
const webUrl = z.string().max(4000).url().refine((value) => /^https?:\/\//i.test(value));
const importSchema = z.object({
  bibliography: bibliographySchema,
  sourceUrl: webUrl,
  pdfUrl: webUrl,
  groupId: z.string().uuid().optional(),
}).strict();
const figshareSchema = z.object({
  sourceUrl: webUrl,
  pdfUrl: webUrl.optional(),
  groupId: z.string().uuid().optional(),
}).strict();

export async function connectorRouter(store, groups, { figshareFetch = fetch } = {}) {
  const keyFile = path.join(store.home, "connector-key");
  await writeFile(keyFile, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  const token = (await readFile(keyFile, "utf8")).trim();
  const router = express.Router();
  router.use((req, res, next) => {
    const origin = req.get("origin");
    const local = !origin || origin === `${req.protocol}://${req.get("host")}`;
    const extension = /^chrome-extension:\/\/[a-p]{32}$/.test(origin || "");
    if (!local && !extension) throw new AppError("Connector access is restricted to the Chrome extension.", 403);
    if (req.path === "/token") {
      if (!isLocalUiRequest(req)) throw new AppError("Get the pairing key from Paperbraid Settings.", 403);
      res.set("Cache-Control", "no-store");
      return next();
    }
    if (extension) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Vary", "Origin");
      res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Paperbraid-Confirmation");
      if (req.method === "OPTIONS") return res.sendStatus(204);
    }
    const supplied = Buffer.from((req.get("authorization") || "").replace(/^Bearer /, ""));
    const expected = Buffer.from(token);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      throw new AppError("Pair the extension using the key in Paperbraid Settings.", 401);
    next();
  });
  router.get("/token", (req, res) => res.json({ token }));
  router.get("/groups", async (req, res) => res.json({ groups: (await groups.list()).map(({ id, name }) => ({ id, name })) }));
  router.post("/papers/:paperId/groups/:groupId", async (req, res) => {
    const paperId = z.string().uuid().parse(req.params.paperId);
    const groupId = z.string().uuid().parse(req.params.groupId);
    await groups.membership(groupId, paperId, true);
    res.sendStatus(204);
  });
  router.post("/import", express.raw({ type: "multipart/form-data", limit: MAX_PDF + 1024 * 1024 }), async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new AppError("Send a PDF and citation metadata.");
    let form;
    try {
      form = await new Response(req.body, { headers: { "Content-Type": req.get("content-type") } }).formData();
    } catch { throw new AppError("The import upload is malformed."); }
    const file = form.get("pdf");
    if (!file || typeof file.arrayBuffer !== "function" || !file.size || file.size > MAX_PDF)
      throw new AppError("Choose a PDF smaller than 100 MiB.");
    let metadata;
    try { metadata = importSchema.parse(JSON.parse(form.get("metadata"))); }
    catch { throw new AppError("The citation metadata is invalid."); }
    if (metadata.groupId) await groups.get(metadata.groupId);
    const result = await importPdf(Buffer.from(await file.arrayBuffer()), metadata, req.get("X-Paperbraid-Confirmation"));
    res.status(result.reused ? 200 : 201).json(result);
  });
  router.post("/figshare", express.json({ limit: "16kb" }), async (req, res) => {
    const { sourceUrl, pdfUrl, groupId } = figshareSchema.parse(req.body);
    if (groupId) await groups.get(groupId);
    const paper = await fetchFigsharePaper(sourceUrl, pdfUrl, MAX_PDF, figshareFetch);
    if (paper.state) return res.json(paper);
    const metadata = importSchema.parse({ sourceUrl, pdfUrl: paper.pdfUrl, bibliography: paper.bibliography, groupId });
    const result = await importPdf(paper.bytes, metadata, req.get("X-Paperbraid-Confirmation"));
    res.status(result.reused ? 200 : 201).json(result);
  });

  async function importPdf(bytes, metadata, confirmation) {
    if (!bytes.subarray(0, 1024).includes(Buffer.from("%PDF-")))
      throw new AppError("The site returned a page instead of a PDF. Open an accessible PDF and try again.");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const citation = metadata.bibliography;
    const title = citation.title && citation.titleSource !== "fallback"
      ? citation.title
      : await titleFromPdf(bytes, citation.title);
    return withImportLock(store, async () => {
      const { identical: entry, skipped } = await checkDuplicate(
        store, { ...metadata, sha256: digest, title }, confirmation,
      );
      let document;
      let restored = false;
      if (entry) {
        try { document = await store.verifySource(entry.id); }
        catch (error) {
          if (error.code !== "ENOENT")
            throw new AppError(`The existing copy of “${entry.title}” has changed or cannot be read. Restore its original PDF before re-importing; its annotations have been preserved.`, 409);
          try {
            try { await writeFile(entry.pdfPath, bytes, { flag: "wx", mode: 0o600 }); restored = true; }
            catch (writeError) { if (writeError.code !== "EEXIST") throw writeError; }
            document = await store.verifySource(entry.id);
          } catch {
            throw new AppError(`The existing copy of “${entry.title}” is unavailable and could not be restored. Reopen its original PDF with its sidecar in Paperbraid, then retry. Existing files and annotations have been preserved.`, 409);
          }
        }
        await loadPaper(entry.pdfPath);
      }
      const reused = Boolean(document);
      if (!document) {
        const directory = path.join(store.home, "papers");
        await mkdir(directory, { recursive: true });
        const destination = path.join(directory, `web-${digest}-${randomUUID()}.pdf`);
        let created = false;
        try {
          await writeFile(destination, bytes, { mode: 0o600, flag: "wx" });
          created = true;
        } catch (error) { if (error.code !== "EEXIST") throw error; }
        try { await loadPaper(destination); }
        catch {
          if (created) await rm(destination, { force: true });
          throw new AppError("This file is not a readable PDF. Download it in Chrome and try again.");
        }
        document = await store.openPaper(destination, {
          title: title || undefined,
          bibliography: metadata.bibliography,
        });
      }
      const id = document.document.id;
      await store.mutate(id, (doc) => {
        const bibliography = doc.document.bibliography || {};
        const incoming = metadata.bibliography;
        if (bibliography.titleSource === "fallback" && incoming.title && incoming.titleSource !== "fallback") {
          bibliography.title = incoming.title;
          bibliography.titleSource = incoming.titleSource || "metadata";
        }
        if (bibliography.typeSource === "fallback" && (incoming.typeSource === "metadata" || (incoming.type !== "misc" && incoming.typeSource !== "fallback"))) {
          bibliography.type = incoming.type;
          bibliography.typeSource = incoming.typeSource || "metadata";
        }
        for (const [key, value] of Object.entries(metadata.bibliography)) {
          if ((!bibliography[key] || (Array.isArray(bibliography[key]) && !bibliography[key].length)) && value)
            bibliography[key] = value;
        }
        bibliography.title ||= doc.document.title;
        doc.document.bibliography = bibliography;
        doc.document.webSource ||= { url: metadata.sourceUrl, pdfUrl: metadata.pdfUrl };
      });
      if (metadata.groupId) await groups.membership(metadata.groupId, id, true);
      return { paperId: id, title: document.document.title, reused, restored, skipped, url: `/?paper=${id}` };
    });
  }
  return router;
}
