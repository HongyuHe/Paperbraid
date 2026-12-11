import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb } from "pdf-lib";
import { loadPaper } from "../server/pdf.js";
import { buildReferences } from "../server/references.js";
import { referenceMatches } from "../shared/references.js";

async function fixture(t, authorYear = false) {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "paperbraid-references-"),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "references.pdf");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const p1 = doc.addPage([612, 792]),
    p2 = doc.addPage([612, 792]);
  const text = (page, value, x, y, heading = false) =>
    page.drawText(value, {
      x,
      y,
      font: heading ? bold : font,
      size: heading ? 14 : 11,
    });
  text(p1, "1 Introduction", 50, 730, true);
  text(
    p1,
    authorYear
      ? "Earlier research (Smith, 2020) motivates the result."
      : "Earlier research [1] motivates the result.",
    50,
    700,
  );
  text(p1, "The construction in Figure 1 satisfies Equation (1).", 50, 680);
  p1.drawRectangle({
    x: 50,
    y: 440,
    width: 230,
    height: 160,
    color: rgb(0.8, 0.9, 0.8),
  });
  text(p1, "Figure", 50, 420);
  text(p1, "1:", 84, 420);
  text(p1, "A network with two endpoints.", 98, 420);
  text(p1, "x + y = z", 70, 320);
  text(p1, "(1)", 270, 320);
  text(p2, "References", 50, 730, true);
  text(
    p2,
    authorYear
      ? "Smith, A. (2020). A reliable network."
      : "[1] A. Smith. A reliable network.",
    50,
    700,
  );
  text(p2, "Proceedings of Example Research, pages 10-20, 2020.", 64, 685);
  text(p2, "https://example.test/reliable", 64, 670);
  text(
    p2,
    authorYear
      ? "Jones, B. (2021). Another network."
      : "[2] B. Jones. Another network.",
    50,
    640,
  );
  text(p2, "An independent reference, 2021.", 64, 625);
  const destinations = doc.context.obj({
    Names: [
      PDFString.of("cite.smith"),
      doc.context.obj([p2.ref, PDFName.of("XYZ"), 50, 710, null]),
      PDFString.of("cite.jones"),
      doc.context.obj([p2.ref, PDFName.of("XYZ"), 50, 655, null]),
    ],
  });
  doc.catalog.set(
    PDFName.of("Names"),
    doc.context.obj({ Dests: destinations }),
  );
  const link = doc.context.register(
    doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [125, 698, 195, 712],
      Border: [0, 0, 0],
      Dest: PDFString.of("cite.smith"),
    }),
  );
  const link2 = doc.context.register(
    doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [50, 650, 75, 662],
      Border: [0, 0, 0],
      Dest: PDFString.of("cite.jones"),
    }),
  );
  const sectionLink = doc.context.register(
    doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [50, 610, 110, 625],
      Border: [0, 0, 0],
      Dest: [p1.ref, PDFName.of("XYZ"), 50, 400, null],
    }),
  );
  p1.node.set(
    PDFName.of("Annots"),
    doc.context.obj([link, link2, sectionLink]),
  );
  await writeFile(file, await doc.save());
  return loadPaper(file);
}

test("reference previews resolve native citations and unlinked figures/equations with complete copyable bibliography entries", async (t) => {
  const paper = await fixture(t);
  const index = await buildReferences(paper);
  const reference = index.targets.find((t) => t.id === "citation:1");
  assert.equal(reference.page, 2);
  assert.match(
    reference.text,
    /Proceedings of Example Research, pages 10-20, 2020/,
  );
  assert.match(reference.text, /https:\/\/example.test\/reliable/);
  assert.doesNotMatch(reference.text, /Jones/);
  assert.ok(
    index.links.some(
      (l) => l.source === "pdf" && l.targetIds.includes("citation:1"),
    ),
  );
  const figure = index.targets.find((t) => t.id === "figure:1");
  assert.deepEqual(
    index.links
      .filter((l) => l.source === "pdf" && l.targetIds.length)
      .map((l) => l.targetIds),
    [["citation:1"], ["citation:2"]],
  );
  assert.ok(figure.rect.y <= (792 - 600) / 792);
  const section = index.links.find(
    (l) => l.source === "pdf" && !l.targetIds.length,
  );
  assert.equal(section.destination.page, 1);
  assert.equal(section.destination.y, (792 - 400) / 792);
  assert.ok(figure.rect.y + figure.rect.height >= (792 - 420) / 792);
  assert.ok(
    index.links.some(
      (l) => l.source === "text" && l.targetIds.includes("figure:1"),
    ),
  );
  assert.ok(
    index.links.some(
      (l) => l.source === "text" && l.targetIds.includes("equation:1"),
    ),
  );
  assert.strictEqual(await buildReferences(paper), index);
});

test("author-year citations use embedded destinations and retain the full reference text", async (t) => {
  const index = await buildReferences(await fixture(t, true));
  const first = index.targets.find((t) => t.destination === "cite.smith");
  assert.ok(first);
  assert.match(first.text, /Smith, A\. \(2020\)/);
  assert.match(first.text, /example.test\/reliable/);
  assert.doesNotMatch(first.text, /Jones/);
  assert.ok(
    index.links.some(
      (l) => l.source === "pdf" && l.targetIds.includes(first.id),
    ),
  );
});

test("reference matching handles citation ranges, clusters, figures with subpanels, and equations without fabricating missing targets", () => {
  const targets = [1, 2, 3, 7].map((n) => ({
    id: `citation:${n}`,
    type: "citation",
    number: String(n),
  }));
  targets.push(
    { id: "figure:2", type: "figure", number: "2" },
    { id: "equation:4", type: "equation", number: "4" },
  );
  const matches = referenceMatches(
    "See [1–3, 7], Fig. 2a and Equation (4); [999] is absent.",
    targets,
  );
  assert.deepEqual(
    referenceMatches("Journal volume 30(4), item (4).", targets),
    [],
  );
  assert.deepEqual(
    referenceMatches("Using (4) gives the result.", targets)[0].targetIds,
    ["equation:4"],
  );
  assert.deepEqual(
    matches.map((m) => m.targetIds),
    [
      ["citation:1", "citation:2", "citation:3", "citation:7"],
      ["figure:2"],
      ["equation:4"],
    ],
  );
});
