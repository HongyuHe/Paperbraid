import express from "express";
import { watch } from "chokidar";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import packageInfo from "../package.json" with { type: "json" };
import { z } from "zod";
import { Store } from "./store.js";
import { Groups } from "./groups.js";
import { Zotero } from "./zotero.js";
import { buildReferences } from "./references.js";
import { LibrarySync } from "./sync.js";
import { Citations } from "./citations.js";
import { connectorRouter } from "./connector.js";
import { isLocalUiRequest } from "./browser-access.js";
import { AgentRunner } from "./agents.js";
import { loadPaper, titleFromPdf } from "./pdf.js";
import { checkDuplicate, DuplicatePaperError, withImportLock } from "./imports.js";
import { AppError } from "./schema.js";
import {
  buildContextBundle,
  exportMarkdown,
  requestPacket,
} from "./context.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
export async function createApp({
  home,
  dev = false,
  agentOptions = {},
  zoteroOptions = {},
  syncOptions = {},
  connectorOptions = {},
} = {}) {
  const store = await new Store({ home }).init();
  const groups = await new Groups(store).init();
  const zotero = new Zotero(zoteroOptions);
  const agents = new AgentRunner(store, agentOptions);
  const sync = new LibrarySync(store, groups, syncOptions);
  const citations = new Citations(store, groups);
  const app = express();
  const clients = new Set();
  let closing = false;
  const watcher = watch([], {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
  });
  const watched = new Set();
  const syncWatchers = async () => {
    if (closing) return;
    const library = await store.library();
    if (closing) return;
    const paths = new Set(library.map((entry) => entry.sidecarPath));
    for (const file of watched) {
      if (paths.has(file)) continue;
      watched.delete(file);
      await watcher.unwatch(file);
    }
    for (const entry of library)
      if (!closing && !watched.has(entry.sidecarPath)) {
        watched.add(entry.sidecarPath);
        watcher.add(entry.sidecarPath);
      }
  };
  await syncWatchers();
  watcher.add([store.registryFile, groups.file]);
  const broadcast = (event, data) => {
    if (closing) return;
    for (const client of clients)
      client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const onChange = (id) => broadcast("paper", { id });
  const onRemoved = (id, details) => broadcast("paper-removed", { id, ...details });
  const onLibrary = () => {
    if (closing) return;
    syncWatchers().catch(() => {});
    broadcast("library", {});
  };
  store.on("change", onChange);
  store.on("paper-removed", onRemoved);
  store.on("library", onLibrary);
  watcher.on("all", (event, file) => {
    if (!["change", "add"].includes(event)) return;
    if ([store.registryFile, groups.file].includes(file)) {
      onLibrary();
      return;
    }
    store
      .library()
      .then((library) => {
        const entry = library.find((e) => e.sidecarPath === file);
        if (entry) broadcast("paper", { id: entry.id });
      })
      .catch(() => {});
  });
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const hostname = req.hostname;
    if (!["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname))
      return next(
        new AppError("Paperbraid accepts local connections only.", 403),
      );
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "no-referrer");
    next();
  });
  app.use("/api/connector", await connectorRouter(store, groups, connectorOptions));
  app.use("/api", (req, res, next) => {
    if (!isLocalUiRequest(req)) return next(new AppError("Cross-origin requests are not allowed.", 403));
    next();
  });
  app.use((req, res, next) => {
    const origin = req.get("origin");
    if (origin && origin !== `${req.protocol}://${req.get("host")}`)
      return next(new AppError("Cross-origin requests are not allowed.", 403));
    next();
  });
  app.post(
    "/api/upload",
    express.raw({ type: "application/pdf", limit: "150mb" }),
    async (req, res) => {
      if (
        !Buffer.isBuffer(req.body) ||
        !req.body.subarray(0, 1024).includes(Buffer.from("%PDF-"))
      )
        throw new AppError("Upload a PDF file.");
      const rawName = decodeURIComponent(req.get("X-Filename") || "paper.pdf");
      const filename =
        path
          .basename(rawName)
          .replace(/[^\p{L}\p{N} ._()-]/gu, "_")
          .replace(/\.pdf$/i, "") || "paper";
      const sha256 = createHash("sha256").update(req.body).digest("hex");
      const dir = path.join(await realpath(store.home), "papers");
      const pdfPath = path.join(dir, `${filename}-${sha256.slice(0, 12)}.pdf`);
      const title = await titleFromPdf(req.body, filename + ".pdf");
      const doc = await withImportLock(store, async () => {
        await checkDuplicate(store, { pdfPath, sha256, title }, req.get("X-Paperbraid-Confirmation"));
        await mkdir(dir, { recursive: true });
        let created = false;
        try {
          await writeFile(pdfPath, req.body, { flag: "wx", mode: 0o600 });
          created = true;
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
          if (!(await readFile(pdfPath)).equals(req.body))
            throw new AppError("The saved PDF has changed. Choose another filename.", 409);
        }
        try {
          return await store.openPaper(pdfPath, { title });
        } catch (error) {
          if (created && !(await store.library()).some((entry) => entry.pdfPath === pdfPath))
            await rm(pdfPath, { force: true });
          throw error;
        }
      });
      res.status(201).json(doc);
    },
  );
  app.use(express.json({ limit: "5mb" }));
  app.post("/api/citations", async (req, res) => res.json(await citations.export(req.body)));
  app.get("/api/health", (req, res) =>
    res.json({ name: "paperbraid", version: packageInfo.version, home: store.home }),
  );
  app.get("/api/library", async (req, res) =>
    res.json({ papers: await store.librarySummaries(), groups: await groups.list() }),
  );
  app.post("/api/open", async (req, res) =>
    res
      .status(201)
      .json(await store.openPaper(z.string().min(1).parse(req.body.path), {}, {
        confirmation: req.get("X-Paperbraid-Confirmation"),
      })),
  );
  app.get("/api/papers/:id", async (req, res) =>
    res.json(await store.detail(req.params.id)),
  );
  app.patch("/api/papers/:id", async (req, res) => {
    const { title } = z.object({ title: z.string() }).strict().parse(req.body);
    res.json(await store.renamePaper(req.params.id, title));
  });
  app.delete("/api/papers/:id", async (req, res) => {
    const options = z.object({
      permanent: z.boolean().optional(),
      expectedPdfPath: z.string().optional(),
    }).strict().parse(req.body ?? {});
    const removed = await store.removePaper(req.params.id, {
      ...options, removeMemberships: (id) => groups.removePaper(id),
    });
    if (removed) res.json(removed);
    else res.sendStatus(204);
  });
  app.get("/api/papers/:id/pdf", async (req, res) => {
    const entry = await store.entry(req.params.id);
    res.type("application/pdf").sendFile(entry.pdfPath, { dotfiles: "allow" });
  });
  app.get("/api/papers/:id/index", async (req, res) => {
    const entry = await store.entry(req.params.id);
    await store.verifySource(req.params.id);
    const paper = await loadPaper(entry.pdfPath);
    res.json({
      references: await buildReferences(paper),
      pages: paper.pages.map(
        ({ number, width, height, rotation, text, items }) => ({
          number,
          width,
          height,
          rotation,
          text,
          items,
        }),
      ),
    });
  });
  app.post("/api/papers/:id/annotations", async (req, res) => {
    const a = await store.annotate(req.params.id, req.body);
    res.status(201).json(a);
    if (req.body.submit) agents.pump().catch(() => {});
  });
  app.post("/api/papers/:id/annotations/combine", async (req, res) => {
    res.json(await store.combineAnnotations(req.params.id, req.body));
  });
  app.post(
    "/api/papers/:id/annotations/:annotationId/parts",
    async (req, res) => {
      res.json(
        await store.appendParts(
          req.params.id,
          req.params.annotationId,
          req.body,
        ),
      );
      if (req.body.submit) agents.pump().catch(() => {});
    },
  );
  app.patch("/api/papers/:id/annotations/:annotationId", async (req, res) => {
    const a = await store.updateAnnotation(
      req.params.id,
      req.params.annotationId,
      req.body,
    );
    res.json(a);
    if (req.body.submit) agents.pump().catch(() => {});
  });
  app.delete("/api/papers/:id/annotations/:annotationId", async (req, res) => {
    await store.remove(req.params.id, req.params.annotationId);
    res.sendStatus(204);
  });
  app.post(
    "/api/papers/:id/annotations/:annotationId/ask",
    async (req, res) => {
      res
        .status(202)
        .json(
          await store.ask(req.params.id, req.params.annotationId, req.body),
        );
      agents.pump().catch(() => {});
    },
  );
  app.put("/api/papers/:id/outline", async (req, res) =>
    res.json(await store.setOutline(req.params.id, req.body.outline)),
  );
  app.get("/api/papers/:id/export", async (req, res) => {
    const doc = await store.read(req.params.id);
    const json = req.query.format === "json";
    res
      .type(json ? "application/json" : "text/markdown")
      .attachment(
        `${doc.document.filename.replace(/\.pdf$/i, "")}.annotations.${json ? "json" : "md"}`,
      )
      .send(json ? JSON.stringify(doc, null, 2) : exportMarkdown(doc));
  });
  app.get("/api/papers/:id/requests/:requestId", async (req, res) =>
    res.json(await requestPacket(store, req.params.id, req.params.requestId)),
  );
  app.delete("/api/papers/:id/requests/:requestId", async (req, res) => {
    await store.removeQuestion(req.params.id, req.params.requestId);
    res.sendStatus(204);
  });
  app.post("/api/papers/:id/requests/:requestId/reply", async (req, res) =>
    res.json(
      await store.reply(req.params.id, req.params.requestId, req.body.text),
    ),
  );
  app.post("/api/papers/:id/requests/:requestId/cancel", async (req, res) =>
    res.json(await store.cancel(req.params.id, req.params.requestId)),
  );
  app.post("/api/papers/:id/requests/:requestId/retry", async (req, res) => {
    res
      .status(202)
      .json(await store.retry(req.params.id, req.params.requestId));
    agents.pump().catch(() => {});
  });
  app.get("/api/requests", async (req, res) =>
    res.json(await store.pending(req.query.paper, req.query.provider)),
  );
  app.get("/api/groups", async (req, res) => res.json(await groups.list()));
  app.post("/api/groups", async (req, res) =>
    res.status(201).json(await groups.save(null, req.body)),
  );
  app.patch("/api/groups/:id", async (req, res) =>
    res.json(await groups.save(req.params.id, req.body)),
  );
  app.patch("/api/groups/:id/papers", async (req, res) => {
    const { paperIds, add } = z.object({
      paperIds: z.array(z.string().min(1)).min(1),
      add: z.boolean(),
    }).parse(req.body);
    res.json(await groups.setMembership(req.params.id, paperIds, add));
  });
  app.put("/api/groups/:id/papers/:paperId", async (req, res) =>
    res.json(await groups.membership(req.params.id, req.params.paperId, true)),
  );
  app.delete("/api/groups/:id/papers/:paperId", async (req, res) =>
    res.json(await groups.membership(req.params.id, req.params.paperId, false)),
  );
  app.delete("/api/groups/:id", async (req, res) => {
    await groups.remove(req.params.id);
    res.sendStatus(204);
  });
  app.post("/api/context", async (req, res) => {
    const input = z
      .object({
        paperIds: z.array(z.string()).optional(),
        groupId: z.string().optional(),
      })
      .parse(req.body);
    res.json(await buildContextBundle(store, groups, input));
  });
  app.get("/api/sync", async (req, res) => res.json(await sync.status()));
  app.put("/api/sync/config", async (req, res) =>
    res.json(await sync.configure(req.body)),
  );
  app.post("/api/sync/preview", async (req, res) =>
    res.json(await sync.preview()),
  );
  app.post("/api/sync/apply", async (req, res) => {
    const input = z
      .object({
        planId: z.string(),
        confirmUpload: z.boolean().default(false),
        commitMessage: z.string().optional(),
        resolutions: z
          .record(z.string(), z.enum(["local", "remote"]))
          .default({}),
      })
      .parse(req.body);
    res.json(await sync.apply(input));
  });
  app.get("/api/zotero/status", async (req, res) =>
    res.json(await zotero.status(req.query.source)),
  );
  app.get("/api/zotero/libraries", async (req, res) =>
    res.json(await zotero.libraries(req.query.source)),
  );
  app.get("/api/zotero/search", async (req, res) =>
    res.json(
      await zotero.search(
        req.query.q,
        req.query.library,
        req.query.start,
        req.query.source,
      ),
    ),
  );
  app.get("/api/zotero/items/:key/attachments", async (req, res) =>
    res.json(
      await zotero.attachments(
        req.params.key,
        req.query.library,
        req.query.source,
      ),
    ),
  );
  app.post("/api/zotero/import", async (req, res) => {
    const input = z
      .object({
        key: z.string(),
        library: z.string().optional(),
        source: z.enum(["auto", "local", "api"]).optional(),
      })
      .parse(req.body);
    res
      .status(201)
      .json(await zotero.import(store, input.key, input.library, input.source, {
        confirmation: req.get("X-Paperbraid-Confirmation"),
      }));
  });
  app.get("/api/events", (req, res) => {
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.flushHeaders();
    res.write("event: ready\ndata: {}\n\n");
    clients.add(res);
    const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 20000);
    heartbeat.unref();
    req.on("close", () => {
      clients.delete(res);
      clearInterval(heartbeat);
    });
  });
  const pdfRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));
  for (const directory of ["cmaps", "standard_fonts", "wasm", "iccs"])
    app.use(
      `/pdfjs/${directory}`,
      express.static(path.join(pdfRoot, directory)),
    );
  let vite;
  if (dev) {
    vite = await (
      await import("vite")
    ).createServer({ root, server: { middlewareMode: true }, appType: "spa" });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(root, "dist/client")));
    app.get("/{*rest}", async (req, res, next) => {
      if (req.path.startsWith("/api/"))
        return next(new AppError("API route not found.", 404));
      res.sendFile(path.join(root, "dist/client/index.html"));
    });
  }
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status =
      error instanceof z.ZodError
        ? 400
        : error.status || (error.code === "ENOENT" ? 404 : 500);
    res.status(status).json({
      ...(error instanceof DuplicatePaperError && { duplicate: error.duplicate }),
      error:
        error instanceof z.ZodError
          ? error.issues
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; ")
          : error.message,
    });
  });
  return {
    app,
    store,
    groups,
    agents,
    async close() {
      closing = true;
      await agents.close();
      await watcher.close();
      for (const client of clients) client.end();
      await vite?.close();
      store.off("change", onChange);
      store.off("paper-removed", onRemoved);
      store.off("library", onLibrary);
    },
  };
}

export async function startServer({ port = 4317, ...options } = {}) {
  const service = await createApp(options);
  const server = createServer(service.app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    ...service,
    server,
    port: server.address().port,
    url: `http://127.0.0.1:${server.address().port}`,
    async close() {
      await service.close();
      server.closeIdleConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
