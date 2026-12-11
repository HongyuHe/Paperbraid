import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Store, sidecarSchema } from "../server/store.js";
import { startServer } from "../server/app.js";
import {
  requestPacket,
  exportMarkdown,
  buildContextBundle,
} from "../server/context.js";
import { importZoteroAnnotations } from "../server/zotero-annotations.js";
import { loadPaper } from "../server/pdf.js";
import {
  setup,
  textAnnotation,
  regionAnnotation,
  waitUntil,
} from "./helpers.js";

const scanned = {
  kind: "region",
  anchor: {
    page: 3,
    rects: [{ x: 0.1, y: 0.1, width: 0.7, height: 0.3 }],
    quote: { exact: "" },
  },
};
const mixed = [textAnnotation, regionAnnotation, scanned];

test("combined text and image selections retain independent anchors, context, exports, and all agent images", async (t) => {
  const { store, groups, paperId, directory } = await setup(t);
  const annotation = await store.annotate(paperId, {
    parts: mixed,
    note: "Compare the passage and both figures.",
    color: "red",
    submit: true,
  });
  assert.deepEqual(
    annotation.parts.map((part) => part.anchor.page),
    [1, 2, 3],
  );
  assert.deepEqual(
    annotation.parts.map((part) => part.kind),
    ["text", "region", "region"],
  );
  assert.equal(annotation.parts[0].context.section.title, "1 Introduction");
  assert.equal(annotation.parts[2].context.textAvailable, false);
  assert.ok(annotation.parts.every((part) => part.anchor.pdfRects.length));
  const reloaded = await new Store({ home: store.home }).init();
  const doc = await reloaded.read(paperId);
  assert.deepEqual(doc.annotations[0].parts, annotation.parts);
  assert.equal(sidecarSchema.safeParse(doc).success, true);
  const packet = await requestPacket(store, paperId, doc.requests[0].id);
  assert.equal(packet.parts.length, 3);
  assert.equal(packet.images.length, 2);
  assert.match(packet.prompt, /Selection 3 of 3 · region · Page 3/);
  assert.match(packet.prompt, /A packet follows a sequence/);
  assert.match(packet.prompt, /Reader's annotation note/);
  for (const image of packet.images)
    assert.ok((await readFile(image)).length > 500);
  assert.equal(new Set(packet.images).size, 2);
  assert.equal(packet.parts[0].anchor.image, undefined);
  assert.equal(packet.parts[2].anchor.image.path, packet.images[1]);
  const markdown = exportMarkdown(doc);
  assert.match(markdown, /Pages 1, 2, 3/);
  assert.equal((markdown.match(/data:image\/png/g) || []).length, 2);
  const bundle = await buildContextBundle(store, groups, {
    paperIds: [paperId],
    out: path.join(directory, "bundle"),
  });
  assert.equal(bundle.images.length, 2);
  const exported = await readFile(bundle.contextPath, "utf8");
  assert.match(exported, /Selection 3 · region · page 3/);
  for (const image of bundle.images)
    assert.ok(exported.includes(path.basename(image)));
});

test("text selections on different pages retain their own quotes and outline context", async (t) => {
  const { store, file, paperId } = await setup(t);
  const pdf = await loadPaper(file);
  const item = pdf.pages[1].items.find((item) => item.text?.trim());
  const other = {
    kind: "text",
    anchor: { page: 2, rects: [item.rect], quote: { exact: item.text } },
  };
  const annotation = await store.annotate(paperId, {
    parts: [textAnnotation, other],
    note: "Connect these passages.",
  });
  assert.equal(
    annotation.parts[0].anchor.quote.exact,
    textAnnotation.anchor.quote.exact,
  );
  assert.equal(annotation.parts[1].anchor.quote.exact, item.text);
  await store.setOutline(paperId, [
    { title: "First section", page: 1, level: 1 },
    { title: "Second section", page: 2, level: 1 },
  ]);
  const updated = (await store.read(paperId)).annotations[0];
  assert.equal(updated.parts[0].context.section.title, "First section");
  assert.equal(updated.parts[1].context.section.title, "Second section");
});

test("adding selections starts a new thread and keeps prior questions bound to their original selection", async (t) => {
  const { store, paperId } = await setup(t);
  const annotation = await store.annotate(paperId, {
    ...textAnnotation,
    submit: true,
  });
  const first = (await store.pending(paperId))[0];
  await store.reply(paperId, first.id, "Original answer.");
  const pending = await store.ask(paperId, annotation.id, {
    text: "Pending follow-up.",
  });
  const changed = await store.appendParts(paperId, annotation.id, {
    parts: [regionAnnotation, scanned],
    expectedVersion: annotation.version,
    note: "Compare all three selections.",
    submit: true,
  });
  assert.equal(changed.parts.length, 3);
  assert.equal(changed.threads.length, 2);
  assert.equal(changed.threads[0].messages[1].text, "Original answer.");
  assert.equal(
    (await store.read(paperId)).requests.find(
      (request) => request.id === pending.id,
    ).status,
    "cancelled",
  );
  const earlier = await requestPacket(store, paperId, first.id);
  assert.equal(earlier.parts.length, 1);
  assert.equal(earlier.images.length, 0);
  assert.equal(earlier.note, textAnnotation.note);
  const current = (await store.pending(paperId))[0];
  const packet = await requestPacket(store, paperId, current.id);
  assert.equal(packet.parts.length, 3);
  assert.equal(packet.images.length, 2);
  assert.deepEqual(packet.history, []);
  const before = await store.read(paperId);
  await assert.rejects(
    store.appendParts(paperId, annotation.id, {
      parts: [textAnnotation],
      expectedVersion: annotation.version,
    }),
    /changed in another window/,
  );
  assert.deepEqual(await store.read(paperId), before);
  await assert.rejects(
    store.reply(paperId, pending.id, "Late answer"),
    /late answer/,
  );
});

test("combining legacy and current annotations keeps notes, completed chats, request links, and historical contexts", async (t) => {
  const { store, paperId, file } = await setup(t);
  const first = await store.annotate(paperId, {
    ...textAnnotation,
    submit: true,
  });
  const firstRequest = (await store.pending(paperId))[0];
  await store.reply(paperId, firstRequest.id, "Answer about text.");
  await store.mutate(paperId, (doc) => {
    delete doc.annotations[0].parts;
    delete doc.annotations[0].threads[0].partIds;
  });
  const second = await store.annotate(paperId, {
    ...regionAnnotation,
    submit: true,
  });
  const secondRequest = (await store.pending(paperId))[0];
  await store.reply(paperId, secondRequest.id, "Answer about the figure.");
  const pending = await store.ask(paperId, second.id, {
    text: "Unfinished figure question.",
  });
  const combined = await store.combineAnnotations(paperId, {
    annotationIds: [first.id, second.id],
  });
  const doc = await store.read(paperId);
  assert.equal(doc.annotations.length, 1);
  assert.equal(combined.id, first.id);
  assert.equal(combined.parts.length, 2);
  assert.equal(
    combined.note,
    `${textAnnotation.note}\n\n${regionAnnotation.note}`,
  );
  assert.deepEqual(
    combined.sourceNotes.map((source) => source.note),
    [textAnnotation.note, regionAnnotation.note],
  );
  assert.equal(combined.threads.length, 3);
  assert.ok(
    doc.requests.every((request) => request.annotationId === combined.id),
  );
  assert.equal(
    doc.requests.find((request) => request.id === pending.id).status,
    "cancelled",
  );
  assert.equal(
    (await requestPacket(store, paperId, firstRequest.id)).images.length,
    0,
  );
  assert.equal(
    (await requestPacket(store, paperId, secondRequest.id)).images.length,
    1,
  );
  assert.equal(
    (await requestPacket(store, paperId, secondRequest.id)).parts[0].anchor
      .page,
    2,
  );
  assert.deepEqual((await store.openPaper(file)).annotations[0], combined);
  const request = await store.ask(paperId, combined.id, {
    text: "How does the figure relate to the passage?",
  });
  const packet = await requestPacket(store, paperId, request.id);
  assert.equal(packet.parts.length, 2);
  assert.equal(packet.images.length, 1);
  assert.deepEqual(packet.history, []);
});

test("combined Zotero annotations remain deduplicated and preserve newer source changes on re-import", async (t) => {
  const { store, doc, paperId } = await setup(t);
  const options = {
    library: "users/0",
    attachmentKey: "ATTACH01",
    source: "local",
  };
  const items = ["ANN00001", "ANN00002"].map((key, pageIndex) => ({
    key,
    parentItem: "ATTACH01",
    itemType: "annotation",
    annotationType: "highlight",
    annotationPosition: JSON.stringify({
      pageIndex,
      rects: [[47, 400, 280, 445]],
    }),
    annotationText: `Selected passage ${pageIndex + 1}`,
    annotationComment: `Source comment ${pageIndex + 1}`,
    annotationColor: "#ffff00",
  }));
  const imported = await importZoteroAnnotations(store, doc, items, options);
  const combined = await store.combineAnnotations(paperId, {
    annotationIds: imported.annotations.map((annotation) => annotation.id),
  });
  const repeated = await importZoteroAnnotations(
    store,
    await store.detail(paperId),
    items,
    options,
  );
  assert.equal(repeated.annotations.length, 1);
  assert.equal(repeated.zoteroImport.unchanged, 2);
  assert.deepEqual(repeated.annotations[0], combined);
  items[1].annotationComment = "Changed in Zotero";
  const changed = await importZoteroAnnotations(
    store,
    await store.detail(paperId),
    items,
    options,
  );
  assert.equal(changed.annotations.length, 1);
  assert.equal(changed.zoteroImport.preserved, 1);
  assert.equal(changed.annotations[0].note, combined.note);
  assert.equal(
    changed.annotations[0].parts[1].zotero.latest.annotationComment,
    "Changed in Zotero",
  );
});

test("invalid combined selections and duplicate merge IDs leave the saved paper unchanged", async (t) => {
  const { store, paperId } = await setup(t);
  const annotation = await store.annotate(paperId, textAnnotation);
  const before = await store.read(paperId);
  await assert.rejects(
    store.annotate(paperId, {
      parts: [
        textAnnotation,
        { ...scanned, anchor: { ...scanned.anchor, page: 99 } },
      ],
    }),
    /page/i,
  );
  await assert.rejects(
    store.combineAnnotations(paperId, {
      annotationIds: [annotation.id, annotation.id],
    }),
    /different annotations/,
  );
  assert.deepEqual(await store.read(paperId), before);
});

test("Codex and Claude receive every image in a combined annotation through the HTTP API", async (t) => {
  const { store, paperId } = await setup(t);
  const saved = [
    process.env.PAPERBRAID_CODEX_BIN,
    process.env.PAPERBRAID_CLAUDE_BIN,
  ];
  process.env.PAPERBRAID_CODEX_BIN = path.resolve("tests/fake-agent.cjs");
  process.env.PAPERBRAID_CLAUDE_BIN = path.resolve("tests/fake-agent.cjs");
  t.after(() => {
    for (const [index, key] of [
      "PAPERBRAID_CODEX_BIN",
      "PAPERBRAID_CLAUDE_BIN",
    ].entries()) {
      if (saved[index]) process.env[key] = saved[index];
      else delete process.env[key];
    }
  });
  const service = await startServer({ home: store.home, port: 0 });
  t.after(() => service.close());
  for (const provider of ["codex", "claude"]) {
    const response = await fetch(
      `${service.url}/api/papers/${paperId}/annotations`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parts: mixed,
          note: "Compare these selections.",
          submit: true,
          provider,
        }),
      },
    );
    assert.equal(response.status, 201);
    const annotation = await response.json();
    const answer = await waitUntil(async () => {
      const saved = (await store.read(paperId)).annotations.find(
        (entry) => entry.id === annotation.id,
      );
      const message = saved.threads[0].messages[1];
      return message.state === "complete" && message.text;
    });
    assert.match(answer, /with 2 image/);
  }
});
