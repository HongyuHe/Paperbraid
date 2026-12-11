import { PDFDocument, StandardFonts, rgb, degrees } from "pdf-lib";
import { createCanvas } from "@napi-rs/canvas";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function createFixture(destination, { rotate = false } = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle("Reading a network, one guarantee at a time");
  doc.setAuthor("Paperbraid sample");
  doc.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  doc.setModificationDate(doc.getCreationDate());
  const regular = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const italic = await doc.embedFont(StandardFonts.TimesRomanItalic);
  const ink = rgb(0.15, 0.18, 0.16);
  const line = (page, text, x, y, size = 11, font = regular) =>
    page.drawText(text, { x, y, size, font, color: ink });
  const paragraph = (page, text, x, y, width = 240, size = 10.5) => {
    let current = "";
    let cursor = y;
    for (const word of text.split(" ")) {
      const candidate = current ? `${current} ${word}` : word;
      if (regular.widthOfTextAtSize(candidate, size) > width && current) {
        line(page, current, x, cursor, size);
        cursor -= 14;
        current = word;
      } else current = candidate;
    }
    if (current) line(page, current, x, cursor, size);
    return cursor - 25;
  };
  const footer = (page, n) => {
    line(
      page,
      "Paperbraid sample - fictional research text for exploring the reader",
      47,
      29,
      8,
      italic,
    );
    line(page, String(n), 553, 29, 9);
  };
  const page = doc.addPage([612, 792]);
  line(page, "Reading a network,", 65, 726, 28, bold);
  line(page, "one guarantee at a time", 65, 693, 28, bold);
  line(page, "Paperbraid sample", 65, 660, 11, italic);
  line(page, "A small paper for careful questions", 65, 642, 10);
  line(page, "Abstract", 47, 598, 13, bold);
  let y = paragraph(
    page,
    "Network guarantees connect local forwarding decisions to a global claim. We study a simple path model in which every packet must reach its destination without visiting a forbidden node. A proof explains why the claim follows from the rules, while an experiment measures how the rules behave under a stated workload.",
    47,
    576,
  );
  line(page, "1 Introduction", 47, y - 4, 14, bold);
  y -= 28;
  y = paragraph(
    page,
    "A packet follows a sequence of forwarding decisions. The safety guarantee says that no reachable decision sends a packet into a forbidden region. The guarantee applies to every path admitted by the model, including paths that were absent from the measured workload.",
    47,
    y,
  );
  y = paragraph(
    page,
    "The key challenge is to connect a sentence in the claim to the assumptions that make the sentence true. An annotation should preserve the selected sentence together with its paragraph and section. A later question can then recover the original meaning without depending on the current page zoom.",
    47,
    y,
  );
  paragraph(
    page,
    "A stable reference records both geometry and text. Geometry locates figures and formulas without a text layer. Text quotes provide a readable description and help detect whether the source document has changed.",
    47,
    y,
  );
  let ry = 598;
  line(page, "2 A path model", 324, ry, 14, bold);
  ry -= 24;
  ry = paragraph(
    page,
    "Let G be a directed graph, let s be a source, and let t be a destination. Each edge represents a possible forwarding step. We mark a set F of forbidden nodes and require every admitted path from s to t to avoid F.",
    324,
    ry,
  );
  line(page, "2.1 Local conditions", 324, ry - 2, 12, bold);
  ry -= 28;
  ry = paragraph(
    page,
    "Every reachable node either forwards to an allowed successor or is the destination. This local condition implies the global safety claim when the transition relation contains all possible forwarding actions. A missing transition can invalidate the proof even when the encoded condition is true.",
    324,
    ry,
  );
  ry = paragraph(
    page,
    "The model deliberately separates safety from progress. A packet may remain in a cycle forever while avoiding every forbidden node. To establish delivery, the argument also needs a decreasing measure or another progress assumption.",
    324,
    ry,
  );
  line(page, "2.2 Reading assumptions", 324, ry - 2, 12, bold);
  ry -= 28;
  paragraph(
    page,
    "The interpretation of a guarantee depends on its quantifiers. A statement about all modeled paths is broader than a statement about one execution. Ask which changes to the forwarding rules preserve the claim and which changes require the proof to be checked again.",
    324,
    ry,
  );
  footer(page, 1);
  const p2 = doc.addPage([612, 792]);
  line(p2, "3 A visual argument", 47, 735, 16, bold);
  paragraph(
    p2,
    "The diagram illustrates an allowed route and a forbidden node. The figure is a raster image. Use the Region tool to select the visual argument and send the crop to an agent.",
    47,
    710,
    515,
  );
  const figure = createCanvas(1040, 400);
  const ctx = figure.getContext("2d");
  ctx.fillStyle = "#fafbf7";
  ctx.fillRect(0, 0, 1040, 400);
  const nodes = [
    { x: 125, y: 165, t: "s" },
    { x: 430, y: 165, t: "v" },
    { x: 735, y: 165, t: "t" },
    { x: 430, y: 330, t: "f" },
  ];
  ctx.strokeStyle = "#6d8860";
  ctx.lineWidth = 6;
  for (const [a, b] of [
    [nodes[0], nodes[1]],
    [nodes[1], nodes[2]],
  ]) {
    ctx.beginPath();
    ctx.moveTo(a.x + 40, a.y);
    ctx.lineTo(b.x - 48, b.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(b.x - 48, b.y);
    ctx.lineTo(b.x - 64, b.y - 10);
    ctx.lineTo(b.x - 64, b.y + 10);
    ctx.closePath();
    ctx.fillStyle = "#6d8860";
    ctx.fill();
  }
  ctx.setLineDash([9, 9]);
  ctx.strokeStyle = "#b8765d";
  ctx.beginPath();
  ctx.moveTo(430, 210);
  ctx.lineTo(430, 282);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const node of nodes) {
    ctx.beginPath();
    ctx.arc(node.x, node.y, 40, 0, Math.PI * 2);
    ctx.fillStyle = node.t === "f" ? "#eed5cc" : "#e4ecd9";
    ctx.fill();
    ctx.strokeStyle = node.t === "f" ? "#b8765d" : "#889e75";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#3e5035";
    ctx.font = "italic 31px Georgia";
    ctx.textAlign = "center";
    ctx.fillText(node.t, node.x, node.y + 10);
  }
  ctx.fillStyle = "#7a8b6c";
  ctx.font = "22px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("Allowed forwarding path", 90, 63);
  ctx.fillStyle = "#b3765d";
  ctx.fillText("Forbidden node", 500, 338);
  const image = await doc.embedPng(figure.toBuffer("image/png"));
  p2.drawImage(image, { x: 47, y: 435, width: 518, height: 200 });
  line(
    p2,
    "Figure 1. A safe path avoids the forbidden node f.",
    55,
    416,
    10,
    italic,
  );
  const equationCanvas = createCanvas(1000, 120);
  const ec = equationCanvas.getContext("2d");
  ec.fillStyle = "#fff";
  ec.fillRect(0, 0, 1000, 120);
  ec.fillStyle = "#1e2b1a";
  ec.font = "italic 38px Georgia";
  ec.fillText(
    "P(s, t) = { p : p starts at s, ends at t, and avoids F }",
    20,
    75,
  );
  const equation = await doc.embedPng(equationCanvas.toBuffer("image/png"));
  p2.drawImage(equation, { x: 47, y: 300, width: 518, height: 62 });
  line(
    p2,
    "Equation 1. The set of safe paths. This equation has no text layer.",
    55,
    282,
    10,
    italic,
  );
  line(p2, "4 Discussion", 47, 236, 14, bold);
  paragraph(
    p2,
    "A proof is only as broad as the model it checks. The safe route in Figure 1 does not establish that every permitted route is safe. A useful follow-up asks how the proof handles the missing edge, or whether the experiment covers a cycle.",
    47,
    212,
    515,
  );
  line(p2, "5 Conclusion", 47, 125, 14, bold);
  paragraph(
    p2,
    "Careful reading preserves the link between a claim, its assumptions, and its evidence. Stable annotations keep that link available for the next conversation.",
    47,
    102,
    515,
  );
  footer(p2, 2);
  const p3 = doc.addPage([612, 792]);
  const scanned = createCanvas(1224, 1584);
  const sc = scanned.getContext("2d");
  sc.fillStyle = "#fff";
  sc.fillRect(0, 0, 1224, 1584);
  sc.fillStyle = "#293b20";
  sc.font = "bold 42px Georgia";
  sc.fillText("Appendix: a page without a text layer", 95, 150);
  sc.font = "26px Georgia";
  sc.fillText(
    "This page is an image. Select a region to annotate its contents.",
    95,
    220,
  );
  sc.fillText(
    "A context packet will include the selected image crop.",
    95,
    264,
  );
  sc.strokeStyle = "#7e9a65";
  sc.lineWidth = 4;
  sc.strokeRect(100, 340, 700, 250);
  sc.font = "italic 40px Georgia";
  sc.fillText("All paths avoid the forbidden set.", 140, 470);
  p3.drawImage(await doc.embedPng(scanned.toBuffer("image/png")), {
    x: 0,
    y: 0,
    width: 612,
    height: 792,
  });
  if (rotate) p3.setRotation(degrees(90));
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, await doc.save());
  return destination;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const destination = path.resolve(
    process.argv[2] || "output/sample-paper.pdf",
  );
  await createFixture(destination);
  console.log(destination);
}
