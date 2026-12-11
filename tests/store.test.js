import test from "node:test";
import assert from "node:assert/strict";
import {
  appendFile,
  copyFile,
  readFile,
  writeFile,
  realpath,
} from "node:fs/promises";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { Store } from "../server/store.js";
import { loadPaper, enrichAnchor } from "../server/pdf.js";
import {
  exportMarkdown,
  requestPacket,
  buildContextBundle,
} from "../server/context.js";
import { setup, textAnnotation, regionAnnotation } from "./helpers.js";

test("notes and highlights persist beside the PDF without enqueuing an agent", async (t) => {
  const { store, paperId, file, directory } = await setup(t);
  const a = await store.annotate(paperId, textAnnotation);
  const reloaded = await new Store({
    home: path.join(directory, "home"),
  }).init();
  const doc = await reloaded.read(paperId);
  assert.equal(doc.annotations[0].id, a.id);
  assert.deepEqual(
    doc.annotations[0].anchor.rects,
    textAnnotation.anchor.rects,
  );
  assert.equal(doc.annotations[0].anchor.pdfRects.length, 1);
  assert.equal(
    doc.annotations[0].anchor.quote.exact,
    textAnnotation.anchor.quote.exact,
  );
  assert.equal(doc.annotations[0].context.section.title, "1 Introduction");
  assert.match(doc.annotations[0].context.paragraph, /forbidden region/);
  assert.equal(doc.requests.length, 0);
  assert.equal(
    JSON.parse(await readFile(`${file}.paperbraid.json`, "utf8")).schemaVersion,
    1,
  );
});

test("region crops contain the selected visual, including on a scanned page", async (t) => {
  const { store, paperId } = await setup(t);
  const a = await store.annotate(paperId, regionAnnotation);
  assert.equal(a.anchor.image.mimeType, "image/png");
  assert.ok(a.anchor.image.width > 1000);
  const image = await loadImage(Buffer.from(a.anchor.image.data, "base64"));
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  const pixels = canvas
    .getContext("2d")
    .getImageData(0, 0, image.width, image.height).data;
  assert.ok([...pixels].filter((v, i) => i % 4 !== 3 && v < 180).length > 1000);
  const scanned = await store.annotate(paperId, {
    ...regionAnnotation,
    anchor: {
      ...regionAnnotation.anchor,
      page: 3,
      rects: [{ x: 0.07, y: 0.05, width: 0.85, height: 0.4 }],
    },
  });
  assert.equal(scanned.context.textAvailable, false);
  assert.ok(scanned.anchor.image.data.length > 500);
});

test("native PDF coordinates round trip on rotated pages", async (t) => {
  const { file } = await setup(t, { rotate: true });
  const input = {
    page: 3,
    rects: [{ x: 0.2, y: 0.1, width: 0.5, height: 0.6 }],
    quote: { exact: "", prefix: "", suffix: "" },
  };
  const { anchor } = await enrichAnchor(file, input, "region");
  const paper = await loadPaper(file);
  const page = await paper.pdf.getPage(3);
  const viewport = page.getViewport({ scale: 1 });
  const [a, b, c, d] = anchor.pdfRects[0];
  const first = viewport.convertToViewportPoint(a, b);
  const last = viewport.convertToViewportPoint(c, d);
  assert.ok(Math.abs(first[0] / viewport.width - 0.2) < 1e-8);
  assert.ok(Math.abs(last[1] / viewport.height - 0.7) < 1e-8);
  assert.equal(anchor.pageSize.rotation, 90);
});

test("two-column selections get their own section and paragraph", async (t) => {
  const { store, paperId } = await setup(t);
  const a = await store.annotate(paperId, {
    ...textAnnotation,
    anchor: {
      page: 1,
      rects: [{ x: 0.529, y: 0.386, width: 0.39, height: 0.09 }],
      quote: {
        exact:
          "Every reachable node either forwards to an allowed successor or is the destination.",
      },
    },
  });
  assert.equal(a.context.section.title, "2.1 Local conditions");
  assert.match(a.context.paragraph, /global safety claim/);
  assert.doesNotMatch(a.context.paragraph, /A packet follows/);
});

test("follow-ups receive only their thread history with section context", async (t) => {
  const { store, paperId } = await setup(t);
  const a = await store.annotate(paperId, { ...textAnnotation, submit: true });
  let request = (await store.pending(paperId))[0];
  await store.reply(
    paperId,
    request.id,
    "Safety covers every path in the model.",
  );
  await store.ask(paperId, a.id, {
    text: "Does that imply delivery?",
    provider: "manual",
  });
  request = (await store.pending(paperId))[0];
  const packet = await requestPacket(store, paperId, request.id);
  assert.equal(packet.history.length, 2);
  assert.match(packet.history[1].text, /every path/);
  assert.match(packet.prompt, /Does that imply delivery/);
  assert.match(packet.context.sectionText, /stable reference/);
  assert.doesNotMatch(packet.context.sectionText, /Let G be a directed graph/);
});

test("editing an original question archives answers and rejects stale responses", async (t) => {
  const { store, paperId } = await setup(t);
  const a = await store.annotate(paperId, { ...textAnnotation, submit: true });
  const first = (await store.pending(paperId))[0];
  await store.reply(paperId, first.id, "An initial answer.");
  const followup = await store.ask(paperId, a.id, {
    text: "A pending follow-up",
  });
  const updated = await store.updateAnnotation(paperId, a.id, {
    note: "What additional assumption ensures progress?",
    restart: true,
    submit: true,
    expectedVersion: 1,
  });
  assert.equal(updated.threads.length, 2);
  assert.equal(updated.threads[0].messages[1].text, "An initial answer.");
  assert.equal(updated.threads[1].messages.length, 2);
  await assert.rejects(
    store.reply(paperId, followup.id, "Late answer."),
    /superseded/,
  );
  const current = (await store.pending(paperId))[0];
  assert.equal(
    (await requestPacket(store, paperId, current.id)).history.length,
    0,
  );
  await assert.rejects(
    store.updateAnnotation(paperId, a.id, {
      note: "stale",
      restart: true,
      expectedVersion: 1,
    }),
    /another window/,
  );
});

test("cross-process-style concurrent writes preserve annotations", async (t) => {
  const { store, paperId, directory } = await setup(t);
  const other = await new Store({ home: path.join(directory, "home") }).init();
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      (i % 2 ? other : store).annotate(paperId, {
        ...textAnnotation,
        note: `Note ${i}`,
      }),
    ),
  );
  const doc = await store.read(paperId);
  assert.equal(doc.annotations.length, 8);
  assert.equal(new Set(doc.annotations.map((a) => a.note)).size, 8);
  assert.equal(doc.revision, 8);
  assert.equal(
    JSON.parse(
      await readFile(`${(await store.entry(paperId)).sidecarPath}.bak`, "utf8"),
    ).revision,
    7,
  );
  const queued = await store.ask(paperId, doc.annotations[0].id, {
    text: "Only one worker should claim this question.",
    provider: "codex",
  });
  const claims = await Promise.all([
    store.claimRequest(paperId, queued.id),
    other.claimRequest(paperId, queued.id),
  ]);
  assert.equal(claims.filter(Boolean).length, 1);
});

test("changed PDFs and damaged sidecars are preserved and rejected", async (t) => {
  const { store, paperId, file } = await setup(t);
  await appendFile(file, "\n% changed version");
  await assert.rejects(store.openPaper(file), /PDF has changed/);
  await assert.rejects(store.detail(paperId), /PDF has changed/);
  const sidecar = (await store.entry(paperId)).sidecarPath;
  await writeFile(sidecar, "{ broken json");
  await assert.rejects(store.openPaper(file));
  assert.equal(await readFile(sidecar, "utf8"), "{ broken json");
});

test("moving a PDF with its sidecar preserves the document identity and anchors", async (t) => {
  const { store, paperId, file, directory } = await setup(t);
  const a = await store.annotate(paperId, textAnnotation);
  const moved = path.join(directory, "renamed.pdf");
  await copyFile(file, moved);
  await copyFile(`${file}.paperbraid.json`, `${moved}.paperbraid.json`);
  const result = await store.openPaper(moved);
  assert.equal(result.document.id, paperId);
  assert.deepEqual(result.annotations[0].anchor, a.anchor);
  assert.equal((await store.entry(paperId)).pdfPath, await realpath(moved));
});

test("Markdown and JSON exports retain visual anchors and archived conversations", async (t) => {
  const { store, paperId } = await setup(t);
  const a = await store.annotate(paperId, {
    ...regionAnnotation,
    submit: true,
  });
  const request = (await store.pending(paperId))[0];
  await store.reply(paperId, request.id, "The lower node belongs to F.");
  await store.updateAnnotation(paperId, a.id, {
    note: "A revised note",
    restart: true,
  });
  const doc = await store.read(paperId);
  const md = exportMarkdown(doc);
  assert.match(md, /data:image\/png;base64/);
  assert.match(md, /archived/);
  assert.match(md, /lower node belongs to F/);
  assert.match(md, /pdfRects/);
  assert.equal(
    JSON.parse(JSON.stringify(doc)).annotations[0].threads.length,
    2,
  );
});

test("many-to-many group membership and whole-group context include full history", async (t) => {
  const { store, groups, paperId, directory, file } = await setup(t);
  const secondPath = path.join(directory, "second.pdf");
  await copyFile(file, secondPath);
  const second = await store.openPaper(secondPath);
  const a = await store.annotate(paperId, {
    ...regionAnnotation,
    submit: true,
  });
  const request = (await store.pending(paperId))[0];
  await store.reply(paperId, request.id, "Answer to keep in the bundle.");
  await store.updateAnnotation(paperId, a.id, {
    note: "New version",
    restart: true,
  });
  const firstGroup = await groups.save(null, {
    name: "Networking",
    paperIds: [paperId, second.document.id],
  });
  const secondGroup = await groups.save(null, {
    name: "To discuss",
    paperIds: [paperId],
  });
  await groups.membership(secondGroup.id, paperId, true);
  assert.equal((await groups.get(secondGroup.id)).paperIds.length, 1);
  const bundle = await buildContextBundle(store, groups, {
    groupId: firstGroup.id,
  });
  const manifest = JSON.parse(await readFile(bundle.manifestPath, "utf8"));
  const text = await readFile(bundle.contextPath, "utf8");
  assert.equal(manifest.papers.length, 2);
  assert.equal(bundle.images.length, 1);
  assert.match(text, /Answer to keep in the bundle/);
  assert.match(text, /Paper text/);
  assert.match(text, /A packet follows/);
  assert.ok((await readFile(bundle.images[0])).length > 500);
  await groups.remove(firstGroup.id);
  assert.equal((await groups.get(secondGroup.id)).paperIds.length, 1);
  assert.equal((await store.read(paperId)).annotations.length, 1);
});

test("outline detection includes wrapped section titles and omits body sentences", async (t) => {
  const { store, paperId } = await setup(t);
  const doc = await store.detail(paperId);
  assert.ok(doc.outline.some((e) => e.title === "2 A path model"));
  assert.ok(
    doc.outline.findIndex((e) => e.title === "1 Introduction") <
      doc.outline.findIndex((e) => e.title === "2 A path model"),
  );
  assert.ok(!doc.outline.some((e) => e.title.startsWith("A small paper")));
  await store.setOutline(paperId, [
    { title: "My corrected section", page: 1, y: 0.3, level: 1 },
  ]);
  const a = await store.annotate(paperId, textAnnotation);
  assert.equal(a.context.section.title, "My corrected section");
  await store.setOutline(paperId, null);
  assert.ok(
    (await store.detail(paperId)).outline.some(
      (e) => e.title === "1 Introduction",
    ),
  );
});
