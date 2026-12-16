import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { normalizeText, unionRects, overlap } from "../shared/geometry.js";
import { AppError } from "./schema.js";
import { embeddedTitle, pdfBibliography, printedTitle } from "./pdf-citation.js";

Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const require = createRequire(import.meta.url);
const pdfRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));
const cache = new Map();

function openPdf(bytes) {
  if (!bytes.subarray(0, 1024).includes(Buffer.from("%PDF-")))
    throw new AppError("The selected file is not a PDF.");
  return pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    fontExtraProperties: true,
    standardFontDataUrl: `${pdfRoot}/standard_fonts/`,
    cMapUrl: `${pdfRoot}/cmaps/`,
    cMapPacked: true,
    wasmUrl: `${pdfRoot}/wasm/`,
    iccUrl: `${pdfRoot}/iccs/`,
    useSystemFonts: true,
  }).promise;
}

async function readPage(pdf, n) {
  const page = await pdf.getPage(n);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  await page.getOperatorList();
  const items = content.items
    .filter((item) => "str" in item && item.str.trim())
    .map((item) => {
      const tx = pdfjs.Util.transform(viewport.transform, item.transform);
      const height = Math.hypot(tx[2], tx[3]) || item.height;
      const style = content.styles[item.fontName];
      const ascent = (style?.ascent ?? 0.8) * height;
      let font;
      try {
        font = page.commonObjs.get(item.fontName);
      } catch {}
      return {
        text: item.str,
        font: height,
        bold:
          !!font?.bold ||
          /bold|black|heavy|cmbx|nimbusromno9l-medi/i.test(
            (font?.name || "") +
              " " +
              item.fontName +
              " " +
              (style?.fontFamily || ""),
          ),
        rect: {
          x: tx[4] / viewport.width,
          y: (tx[5] - ascent) / viewport.height,
          width: Math.abs(item.width) / viewport.width,
          height: height / viewport.height,
        },
      };
    });
  const lines = makeLines(items, viewport);
  const paragraphs = makeParagraphs(lines);
  return {
    number: n,
    width: viewport.width,
    height: viewport.height,
    rotation: viewport.rotation,
    items,
    lines,
    paragraphs,
    text: paragraphs.map((p) => p.text).join("\n\n"),
  };
}

function firstPageTitle(page, filename) {
  const first = page.paragraphs[0];
  return first?.text.length < 250 && first.rect.y < 0.18
    ? first.text
    : path.basename(filename, path.extname(filename));
}

export async function titleFromPdf(bytes, filename) {
  let pdf;
  try {
    pdf = await openPdf(bytes);
    const metadata = await pdf.getMetadata().catch(() => ({}));
    const title = embeddedTitle(metadata);
    if (title) return title;
    const page = await readPage(pdf, 1);
    return printedTitle(page) || firstPageTitle(page, filename);
  } catch {
    throw new AppError("This file is not a readable PDF.");
  } finally {
    await pdf?.loadingTask.destroy();
  }
}

export async function readCitation(file, sha256) {
  const bytes = await readFile(file);
  if (createHash("sha256").update(bytes).digest("hex") !== sha256)
    throw new AppError("The PDF has changed since import.", 409);
  const pdf = await openPdf(bytes);
  try {
    const first = await readPage(pdf, 1);
    const metadata = await pdf.getMetadata().catch(() => ({}));
    const pages = [first];
    if (pdf.numPages > 1 && first.lines.some((l) => l.rect.y > 0.88 && /\bVol(?:ume)?\b/i.test(l.text)))
      pages.push(await readPage(pdf, pdf.numPages));
    return { fields: pdfBibliography(metadata, pages), text: first.text };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

export async function loadPaper(file) {
  const info = await stat(file);
  const stamp = `${info.mtimeMs}:${info.size}:${info.ino}`;
  const cached = cache.get(file);
  if (cached?.stamp === stamp) return cached.promise;
  if (cached) cached.promise.then((p) => p.pdf.loadingTask.destroy()).catch(() => {});
  const loading = (async () => {
    const pdf = await openPdf(await readFile(file));
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) pages.push(await readPage(pdf, n));
    const metadata = await pdf.getMetadata().catch(() => ({}));
    const nativeOutline = [];
    async function visit(nodes, level = 1) {
      for (const node of nodes || []) {
        try {
          const dest =
            typeof node.dest === "string"
              ? await pdf.getDestination(node.dest)
              : node.dest;
          if (dest?.[0]) {
            const index =
              typeof dest[0] === "number"
                ? dest[0]
                : await pdf.getPageIndex(dest[0]);
            const page = pages[index];
            const y =
              typeof dest[3] === "number"
                ? Math.max(0, Math.min(1, 1 - dest[3] / page.height))
                : 0;
            nativeOutline.push({
              title: node.title,
              page: index + 1,
              y,
              level,
              source: "PDF bookmarks",
              x: typeof dest[2] === "number" ? dest[2] / page.width : 0,
              order: nearestParagraph(page, {
                x: typeof dest[2] === "number" ? dest[2] / page.width : 0,
                y,
                width: 0.1,
                height: 0.02,
              }),
            });
          }
        } catch {}
        await visit(node.items, Math.min(6, level + 1));
      }
    }
    await visit(await pdf.getOutline());
    const detected = pages.flatMap((page) =>
      page.paragraphs.flatMap((p, order) =>
        p.heading
          ? [
              {
                title: p.text,
                page: page.number,
                y: p.rect.y,
                x: p.rect.x,
                order,
                level: headingLevel(p.text),
                source: "Detected section",
              },
            ]
          : [],
      ),
    );
    const firstSection = detected.find((e) =>
      /^(abstract|\d+[.\s])/i.test(e.title),
    );
    const numbered =
      detected.filter((e) => /^\d+(?:\.\d+)*\.?\s+[A-Za-z]/.test(e.title))
        .length >= 3;
    const trimmed = detected.filter(
      (e) =>
        (!firstSection ||
          e.page > firstSection.page ||
          e.y >= firstSection.y - 0.01) &&
        e.title.length < 180 &&
        (!numbered ||
          /^(?:\d+(?:\.\d+)*\.?\s+[A-Za-z]|[A-Z]\.?\s+[A-Z][a-z])/.test(
            e.title,
          ) ||
          /^(abstract|references|bibliography|acknowledg(?:e)?ments|appendix)\b/i.test(
            e.title,
          )),
    );
    const outline = [...trimmed];
    const comparable = (title) =>
      normalizeText(title)
        .replace(/^(?:\d+(?:\.\d+)*\.?|[A-Z]\.?)\s+/, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, "");
    for (const entry of nativeOutline) {
      const match = outline.find(
        (e) =>
          e.page === entry.page &&
          (comparable(e.title) === comparable(entry.title) ||
            (Math.abs(e.y - entry.y) < 0.04 &&
              (comparable(e.title).startsWith(comparable(entry.title)) ||
                comparable(entry.title).startsWith(comparable(e.title))))),
      );
      if (match) {
        match.level = entry.level;
        match.source = "PDF bookmark + detected heading";
      } else outline.push(entry);
    }
    outline.sort((a, b) => a.page - b.page || a.order - b.order || a.y - b.y);
    const bibliography = pdfBibliography(metadata, pages);
    return {
      pdf,
      pages,
      outline,
      title: bibliography.title || firstPageTitle(pages[0], file),
      bibliography,
      pageCount: pdf.numPages,
    };
  })();
  cache.set(file, { stamp, promise: loading });
  loading.catch(() => {
    if (cache.get(file)?.promise === loading) cache.delete(file);
  });
  return loading;
}

function makeLines(items, viewport) {
  const twoColumns =
    items.filter(
      (i) =>
        i.rect.x < 0.25 && i.rect.width > 0.2 && i.rect.x + i.rect.width < 0.54,
    ).length >= 5 &&
    items.filter(
      (i) => i.rect.x > 0.45 && i.rect.x < 0.65 && i.rect.width > 0.2,
    ).length >= 5;
  const rows = [];
  for (const item of [...items].sort(
    (a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x,
  )) {
    let row = rows.find(
      (r) =>
        Math.abs(r.y - item.rect.y) <
        (Math.min(r.font, item.font) / viewport.height) * 0.45,
    );
    if (!row) {
      row = { y: item.rect.y, font: item.font, items: [] };
      rows.push(row);
    }
    row.items.push(item);
  }
  const lines = [];
  for (const row of rows) {
    let group = [];
    const flush = () => {
      if (!group.length) return;
      lines.push({
        text: normalizeText(group.map((i) => i.text).join(" ")),
        rect: unionRects(group.map((i) => i.rect)),
        font:
          group.reduce((sum, i) => sum + i.font * i.text.length, 0) /
          Math.max(
            1,
            group.reduce((sum, i) => sum + i.text.length, 0),
          ),
        bold:
          group
            .filter((i) => i.bold)
            .reduce((sum, i) => sum + i.text.length, 0) /
            Math.max(
              1,
              group.reduce((sum, i) => sum + i.text.length, 0),
            ) >
          0.8,
      });
      group = [];
    };
    for (const item of row.items.sort((a, b) => a.rect.x - b.rect.x)) {
      const prev = group.at(-1);
      if (
        prev &&
        ((twoColumns &&
          prev.rect.x < 0.5 &&
          prev.rect.x + prev.rect.width < 0.52 &&
          item.rect.x >= 0.5) ||
          item.rect.x - prev.rect.x - prev.rect.width >
            Math.max(0.018, (item.font * 1.2) / viewport.width))
      )
        flush();
      group.push(item);
    }
    flush();
  }
  const left = lines.filter(
    (l) => l.rect.x < 0.4 && l.rect.x + l.rect.width < 0.55,
  );
  const right = lines.filter((l) => l.rect.x > 0.45 && l.rect.width > 0.15);
  if (left.length < 5 || right.length < 5)
    return lines.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const spanning = lines
    .filter((l) => l.rect.x < 0.4 && l.rect.x + l.rect.width > 0.62)
    .sort((a, b) => a.rect.y - b.rect.y);
  const result = [];
  let previous = -1;
  for (const boundary of [...spanning, { rect: { y: 2 } }]) {
    const band = lines.filter(
      (l) =>
        !spanning.includes(l) &&
        l.rect.y >= previous &&
        l.rect.y < boundary.rect.y,
    );
    result.push(
      ...band
        .filter((l) => l.rect.x < 0.45)
        .sort((a, b) => a.rect.y - b.rect.y),
      ...band
        .filter((l) => l.rect.x >= 0.45)
        .sort((a, b) => a.rect.y - b.rect.y),
    );
    if (boundary.rect.y < 2) result.push(boundary);
    previous = boundary.rect.y;
  }
  return result;
}

function headingLevel(text) {
  const numbered = text.match(/^(\d+(?:\.\d+)*)(?:\.?\s)/);
  return numbered ? Math.min(6, numbered[1].split(".").length) : 1;
}

export function isHeading(line, bodyFont) {
  const text = line.text.trim();
  if (
    text.length > 155 ||
    text.split(/\s+/).length > 18 ||
    /[.;,]$/.test(text) ||
    /^(Figure|Fig\.|Table|Algorithm|Theorem|Lemma|Definition|Proof|Corollary|Proposition)\b/i.test(
      text,
    )
  )
    return false;
  if (
    /^(abstract|references|bibliography|acknowledg(?:e)?ments|appendix(?:\s+[A-Z])?|supplementary material)$/i.test(
      text,
    )
  )
    return true;
  const sectionStart =
    /^(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+[A-Za-z]/.test(text) ||
    /^[A-Z]\.?\s+[A-Z][a-z]/.test(text);
  if (
    sectionStart &&
    (line.bold ||
      line.font > bodyFont * 1.04 ||
      /^[\d.IVX]+\s+[A-Z][A-Z\s-]+$/.test(text))
  )
    return true;
  return (
    line.font >= bodyFont * 1.14 &&
    text.split(/\s+/).length <= 9 &&
    text.length < 90 &&
    line.rect.y > 0.12 &&
    !/[.;:=+∑]/.test(text) &&
    !/^[\d\W]+$/.test(text)
  );
}

function makeParagraphs(lines) {
  lines = lines.filter((l) => l.rect.y > 0.02 && l.rect.y < 0.935);
  const fontWeights = new Map();
  for (const line of lines.filter((l) => l.text.length > 25)) {
    const font = Math.round(line.font * 2) / 2;
    fontWeights.set(font, (fontWeights.get(font) || 0) + line.text.length);
  }
  const bodyFont = [...fontWeights].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;
  const paragraphs = [];
  let group = [];
  const flush = () => {
    if (!group.length) return;
    const text = normalizeText(group.map((l) => l.text).join("\n"));
    paragraphs.push({
      text,
      rect: unionRects(group.map((l) => l.rect)),
      heading: isHeading(group[0], bodyFont),
    });
    group = [];
  };
  for (const line of lines) {
    const heading = isHeading(line, bodyFont);
    const prev = group.at(-1);
    const continuation =
      prev &&
      group.length < 3 &&
      group.reduce((sum, l) => sum + l.text.length, 0) + line.text.length <
        170 &&
      isHeading(group[0], bodyFont) &&
      Math.abs(line.font - prev.font) < 0.6 &&
      Math.abs(line.rect.x - prev.rect.x) < 0.045 &&
      line.rect.y > prev.rect.y &&
      line.rect.y - prev.rect.y < prev.rect.height * 1.8 &&
      !/^(?:\d+(?:\.\d+)*\.?\s|[A-Z]\.?\s+[A-Z][a-z])/.test(line.text) &&
      !/^(abstract|references|bibliography|appendix)$/i.test(line.text);
    const indentedParagraph =
      prev &&
      line.rect.y > prev.rect.y &&
      line.rect.x - prev.rect.x > 0.009 &&
      line.rect.x - prev.rect.x < 0.06 &&
      /[.!?]$/.test(prev.text);
    if (
      prev &&
      !continuation &&
      (indentedParagraph ||
        heading ||
        isHeading(group[0], bodyFont) ||
        line.rect.y < prev.rect.y - 0.005 ||
        line.rect.y - prev.rect.y > prev.rect.height * 1.65 ||
        Math.abs(line.rect.x - prev.rect.x) > 0.13)
    )
      flush();
    group.push(line);
  }
  flush();
  return paragraphs;
}

export function nearestParagraph(page, bbox) {
  let best = -Infinity;
  let index = 0;
  page.paragraphs.forEach((p, i) => {
    const score =
      overlap(p.rect, bbox) * 100 -
      Math.abs(p.rect.y - bbox.y) -
      Math.abs(p.rect.x - bbox.x) * 0.6;
    if (score > best) {
      best = score;
      index = i;
    }
  });
  return index;
}

export function sectionPosition(entry, pages) {
  return (
    entry.page * 100000 +
    (entry.order ??
      nearestParagraph(pages[entry.page - 1], {
        x: entry.x || 0,
        y: entry.y,
        width: 0.05,
        height: 0.01,
      }))
  );
}

export function sectionAt(outline, pages, page, paragraphIndex) {
  const position = page * 100000 + paragraphIndex;
  return (
    [...outline]
      .sort((a, b) => sectionPosition(a, pages) - sectionPosition(b, pages))
      .filter((e) => sectionPosition(e, pages) <= position)
      .at(-1) || null
  );
}

export async function enrichAnchor(file, input, kind, customOutline) {
  const paper = await loadPaper(file);
  const page = paper.pages[input.page - 1];
  if (!page) throw new AppError("The annotation page is outside the paper.");
  const pdfPage = await paper.pdf.getPage(input.page);
  const viewport = pdfPage.getViewport({ scale: 1 });
  const pdfRects = input.rects.map((r) => {
    const a = viewport.convertToPdfPoint(r.x * page.width, r.y * page.height);
    const b = viewport.convertToPdfPoint(
      (r.x + r.width) * page.width,
      (r.y + r.height) * page.height,
    );
    return [...a, ...b];
  });
  const bbox = unionRects(input.rects);
  const selected = page.items.filter((item) =>
    input.rects.some(
      (rect) =>
        overlap(rect, item.rect) > item.rect.width * item.rect.height * 0.18,
    ),
  );
  const exact =
    input.quote.exact || normalizeText(selected.map((i) => i.text).join(" "));
  const outline = customOutline || paper.outline;
  let pIndex = page.paragraphs.findIndex(
    (p) => exact && normalizeText(p.text).includes(normalizeText(exact)),
  );
  if (pIndex < 0) pIndex = nearestParagraph(page, bbox);
  const section = sectionAt(outline, paper.pages, input.page, pIndex);
  const paragraph = page.paragraphs[pIndex]?.text || "";
  const quotePos = normalizeText(paragraph).indexOf(normalizeText(exact));
  const caption =
    page.paragraphs
      .filter((p) => /^(?:Figure|Fig\.|Table|Equation)\s*\d+/i.test(p.text))
      .sort(
        (a, b) =>
          Math.abs(a.rect.y - bbox.y - bbox.height) -
          Math.abs(b.rect.y - bbox.y - bbox.height),
      )[0]?.text || "";
  const quote = {
    exact,
    source: input.quote.exact
      ? "selected-text"
      : exact
        ? "extracted-region"
        : "unavailable",
    prefix:
      input.quote.prefix ||
      (quotePos >= 0
        ? paragraph.slice(Math.max(0, quotePos - 160), quotePos)
        : ""),
    suffix:
      input.quote.suffix ||
      (quotePos >= 0
        ? paragraph.slice(
            quotePos + normalizeText(exact).length,
            quotePos + normalizeText(exact).length + 160,
          )
        : ""),
  };
  const anchor = {
    ...input,
    quote,
    snippet: exact || input.description || caption || "",
    snippetSource: exact
      ? quote.source
      : input.description
        ? "user-description"
        : caption
          ? "nearby-caption"
          : "unavailable",
    pdfRects,
    coordinateSpace: "normalized-viewport",
    pageSize: {
      width: page.width,
      height: page.height,
      rotation: page.rotation,
    },
  };
  if (kind === "region")
    anchor.image = await cropRegion(paper.pdf, input.page, bbox);
  const context = {
    section,
    paragraph,
    before: page.paragraphs[pIndex - 1]?.text || "",
    after: page.paragraphs[pIndex + 1]?.text || "",
    pageText: page.text,
    textAvailable: !!page.text.trim(),
  };
  return { anchor, context };
}

export async function cropRegion(pdf, pageNumber, rect, ink) {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(
    3,
    2400 / Math.max(base.width * rect.width, base.height * rect.height),
  );
  const viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.ceil(viewport.width * rect.width));
  const height = Math.max(1, Math.ceil(viewport.height * rect.height));
  const canvas = createCanvas(width, height);
  await page.render({
    canvas,
    canvasContext: canvas.getContext("2d"),
    viewport,
    transform: [
      1,
      0,
      0,
      1,
      -rect.x * viewport.width,
      -rect.y * viewport.height,
    ],
    background: "#ffffff",
  }).promise;
  if (ink) {
    const context = canvas.getContext("2d");
    context.strokeStyle = ink.color;
    context.lineWidth = ink.width * viewport.width;
    context.lineCap = "round";
    context.lineJoin = "round";
    for (const points of ink.paths) {
      context.beginPath();
      points.forEach(([x, y], i) =>
        context[i ? "lineTo" : "moveTo"](
          (x - rect.x) * viewport.width,
          (y - rect.y) * viewport.height,
        ),
      );
      context.stroke();
    }
  }
  return {
    mimeType: "image/png",
    data: canvas.toBuffer("image/png").toString("base64"),
    width,
    height,
  };
}

export async function forgetPdf(file) {
  const entry = cache.get(file);
  if (!entry) return;
  cache.delete(file);
  try { await (await entry.promise).pdf.loadingTask.destroy(); } catch {}
}

export async function clearPdfCache() {
  await Promise.all([...cache.keys()].map(forgetPdf));
}
