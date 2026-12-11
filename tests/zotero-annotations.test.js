import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setup } from "./helpers.js";
import { importZoteroAnnotations } from "../server/zotero-annotations.js";
import { Zotero, ZoteroAPI } from "../server/zotero.js";
import { loadPaper } from "../server/pdf.js";

const options = {
  library: "users/0",
  attachmentKey: "ATTACH01",
  source: "local",
};
const annotation = (key, type, position, extra = {}) => ({
  key,
  parentItem: "ATTACH01",
  itemType: "annotation",
  annotationType: type,
  annotationPosition: JSON.stringify(position),
  annotationColor: "#f19837",
  annotationText:
    type === "highlight" || type === "underline"
      ? "A packet follows a sequence of forwarding decisions."
      : "",
  annotationComment: "A comment from Zotero",
  ...extra,
});
const highlight = annotation("ANN00001", "highlight", {
  pageIndex: 0,
  rects: [[47, 400, 280, 445]],
});

test("Zotero import preserves original coordinates, colors, notes, multipart highlights, ink and rotated regions without asking AI", async (t) => {
  const f = await setup(t, { rotate: true });
  const items = [
    highlight,
    annotation("ANN00002", "underline", {
      pageIndex: 0,
      rects: [[47, 30, 280, 45]],
      nextPageRects: [[47, 730, 280, 745]],
    }),
    annotation("ANN00003", "image", {
      pageIndex: 2,
      rects: [[50, 495, 400, 620]],
    }),
    annotation("ANN00004", "ink", {
      pageIndex: 1,
      width: 3,
      paths: [[100, 500, 160, 550, 200, 510]],
    }),
    annotation("ANN00005", "note", {
      pageIndex: 0,
      rects: [[47, 500, 65, 518]],
    }),
    annotation("ANN00006", "text", {
      pageIndex: 0,
      rects: [[47, 500, 165, 518]],
    }),
  ];
  const imported = await importZoteroAnnotations(
    f.store,
    f.doc,
    items,
    options,
  );
  assert.equal(imported.zoteroImport.added, 7);
  assert.equal(imported.zoteroImport.skipped, 0);
  assert.equal(imported.requests.length, 0);
  assert.equal(imported.annotations[0].note, highlight.annotationComment);
  assert.equal(imported.annotations[0].color, "#f19837");
  assert.match(imported.annotations[0].context.paragraph, /packet/i);
  const image = imported.annotations.find((a) => a.zotero.type === "image");
  const pdfPage = await (await loadPaper(f.file)).pdf.getPage(3);
  const viewport = pdfPage.getViewport({ scale: 1 });
  const xy = [
    ...viewport.convertToViewportPoint(50, 495),
    ...viewport.convertToViewportPoint(400, 620),
  ];
  assert.equal(
    image.anchor.rects[0].x,
    Math.min(xy[0], xy[2]) / viewport.width,
  );
  assert.equal(
    image.anchor.rects[0].y,
    Math.min(xy[1], xy[3]) / viewport.height,
  );
  assert.equal(image.anchor.pageSize.rotation, 90);
  assert.equal(
    Buffer.from(image.anchor.image.data, "base64").subarray(1, 4).toString(),
    "PNG",
  );
  assert.equal(
    imported.annotations.find((a) => a.zotero.type === "ink").anchor.ink
      .paths[0].length,
    3,
  );
  const reopened = await f.store.openPaper(f.file);
  assert.deepEqual(reopened.annotations, imported.annotations);
  const repeated = await importZoteroAnnotations(
    f.store,
    reopened,
    items,
    options,
  );
  assert.equal(repeated.zoteroImport.unchanged, 7);
  assert.deepEqual(repeated.annotations, imported.annotations);
});

test("re-import refreshes untouched annotations and preserves edited notes and agent discussions", async (t) => {
  const f = await setup(t);
  let doc = await importZoteroAnnotations(f.store, f.doc, [highlight], options);
  const id = doc.annotations[0].id;
  const changed = { ...highlight, annotationComment: "Changed in Zotero" };
  doc = await importZoteroAnnotations(f.store, doc, [changed], options);
  assert.equal(doc.zoteroImport.updated, 1);
  assert.equal(doc.annotations[0].id, id);
  assert.equal(doc.annotations[0].note, changed.annotationComment);
  await f.store.updateAnnotation(f.paperId, id, {
    note: "My Paperbraid question",
  });
  await f.store.ask(f.paperId, id, { text: "Explain", provider: "manual" });
  const request = (await f.store.pending(f.paperId))[0];
  await f.store.reply(f.paperId, request.id, "An existing answer");
  const before = await f.store.read(f.paperId);
  const newer = { ...changed, annotationComment: "Another Zotero change" };
  doc = await importZoteroAnnotations(f.store, doc, [newer], options);
  assert.equal(doc.zoteroImport.preserved, 1);
  assert.equal(doc.annotations[0].note, "My Paperbraid question");
  assert.equal(
    doc.annotations[0].zotero.latest.annotationComment,
    newer.annotationComment,
  );
  assert.deepEqual(doc.annotations[0].threads, before.annotations[0].threads);
  assert.deepEqual(doc.requests, before.requests);
});

test("invalid annotation coordinates are reported instead of silently discarded", async (t) => {
  const f = await setup(t);
  const doc = await importZoteroAnnotations(
    f.store,
    f.doc,
    [
      highlight,
      annotation("BROKEN01", "image", {
        pageIndex: 99,
        rects: [[1, 1, 10, 10]],
      }),
    ],
    options,
  );
  assert.equal(doc.zoteroImport.added, 1);
  assert.equal(doc.zoteroImport.skipped, 1);
  assert.match(doc.zoteroImport.warnings[0], /BROKEN01/);
});

test("annotation API pages beyond 100 items and local PDF import falls back to API metadata", async (t) => {
  const f = await setup(t);
  const directory = path.join(f.directory, "Zotero");
  await mkdir(path.join(directory, "storage", "ATTACH01"), { recursive: true });
  await copyFile(
    f.file,
    path.join(directory, "storage", "ATTACH01", "paper.pdf"),
  );
  await writeFile(path.join(directory, "zotero.sqlite"), "locked fixture");
  const starts = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.searchParams.get("itemType") !== "annotation") {
      res.setHeader("Total-Results", "0");
      return res.end("[]");
    }
    const start = Number(url.searchParams.get("start"));
    starts.push(start);
    res.setHeader("Total-Results", "101");
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify(
        Array.from({ length: start === 0 ? 100 : 1 }, (_, i) => ({
          key: `A${String(start + i).padStart(7, "0")}`,
          data: { ...highlight, key: `A${String(start + i).padStart(7, "0")}` },
        })),
      ),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal(
    (await new ZoteroAPI({ base }).annotations("ATTACH01")).length,
    101,
  );
  const zotero = new Zotero({
    directory,
    userHome: f.directory,
    base,
    source: "auto",
  });
  const imported = await zotero.import(f.store, "ATTACH01", "users/0");
  assert.equal(imported.zoteroImport.source, "api");
  assert.equal(imported.zoteroImport.added, 101);
  assert.match(imported.pdfPath, /Zotero\/storage\/ATTACH01\/paper.pdf$/);
  assert.deepEqual(starts, [0, 100, 0, 100]);
});
