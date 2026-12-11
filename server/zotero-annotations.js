import { createHash, randomUUID } from "node:crypto";
import { loadPaper, enrichAnchor, cropRegion } from "./pdf.js";
import { clampRect, unionRects } from "../shared/geometry.js";
import { annotationParts } from "../shared/annotations.js";

export function zoteroRect(viewport, rect) {
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite))
    throw new Error("Invalid PDF annotation rectangle");
  const [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]);
  const [x2, y2] = viewport.convertToViewportPoint(rect[2], rect[3]);
  const left = Math.max(0, Math.min(x1, x2));
  const top = Math.max(0, Math.min(y1, y2));
  return clampRect({
    x: left / viewport.width,
    y: top / viewport.height,
    width: (Math.max(x1, x2) - left) / viewport.width,
    height: (Math.max(y1, y2) - top) / viewport.height,
  });
}

async function convert(file, item, library, attachmentKey, outline) {
  const data = item.data || item;
  const key = item.key || data.key;
  if (!/^[A-Z0-9]{8}$/.test(key || ""))
    throw new Error("Missing annotation key");
  if (data.parentItem !== attachmentKey)
    throw new Error("Annotation belongs to another attachment");
  const position =
    typeof data.annotationPosition === "string"
      ? JSON.parse(data.annotationPosition)
      : data.annotationPosition;
  if (!Number.isInteger(position?.pageIndex) || position.pageIndex < 0)
    throw new Error("Invalid annotation page");
  const type = data.annotationType;
  if (
    !["highlight", "underline", "image", "note", "text", "ink"].includes(type)
  )
    throw new Error(`Unsupported Zotero annotation type: ${type}`);
  const paper = await loadPaper(file);
  const color = /^#[\da-f]{6}$/i.test(data.annotationColor || "")
    ? data.annotationColor
    : "yellow";
  const note = data.annotationComment || "";
  const snapshot = {
    type,
    position,
    text: data.annotationText || "",
    note,
    color,
  };
  const sourceHash = createHash("sha256")
    .update(JSON.stringify(snapshot))
    .digest("hex");
  const parts = [
    {
      page: position.pageIndex + 1,
      rects: position.rects,
      paths: position.paths,
    },
  ];
  if (position.nextPageRects?.length)
    parts.push({ page: position.pageIndex + 2, rects: position.nextPageRects });
  const result = [];
  for (const [part, source] of parts.entries()) {
    const page = await paper.pdf.getPage(source.page);
    const viewport = page.getViewport({ scale: 1 });
    let nativeRects = source.rects;
    let paths;
    if (type === "ink" && source.paths?.length) {
      if (
        !source.paths.every(
          (p) =>
            Array.isArray(p) &&
            p.length >= 4 &&
            p.length % 2 === 0 &&
            p.every(Number.isFinite),
        )
      )
        throw new Error("Invalid ink coordinates");
      const points = source.paths.flatMap((p) =>
        Array.from({ length: p.length / 2 }, (_, i) =>
          p.slice(i * 2, i * 2 + 2),
        ),
      );
      const pad = Math.max(1, Number(position.width) || 1);
      nativeRects = [
        [
          Math.min(...points.map((p) => p[0])) - pad,
          Math.min(...points.map((p) => p[1])) - pad,
          Math.max(...points.map((p) => p[0])) + pad,
          Math.max(...points.map((p) => p[1])) + pad,
        ],
      ];
      paths = source.paths.map((p) =>
        Array.from({ length: p.length / 2 }, (_, i) => {
          const [x, y] = viewport.convertToViewportPoint(
            p[i * 2],
            p[i * 2 + 1],
          );
          return [x / viewport.width, y / viewport.height];
        }),
      );
    }
    const rects = (nativeRects || [])
      .map((r) => zoteroRect(viewport, r))
      .filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length)
      throw new Error(
        "Annotation is outside the PDF page or has no coordinates",
      );
    const kind = ["highlight", "underline"].includes(type) ? "text" : "region";
    const enriched = await enrichAnchor(
      file,
      {
        page: source.page,
        rects,
        quote: { exact: snapshot.text, prefix: "", suffix: "" },
        description: `Zotero ${type}${parts.length > 1 ? ` (part ${part + 1} of ${parts.length})` : ""}`,
      },
      kind,
      outline,
    );
    if (paths) {
      enriched.anchor.ink = {
        paths,
        width: (Number(position.width) || 1) / viewport.width,
        color,
      };
      enriched.anchor.image = await cropRegion(
        paper.pdf,
        source.page,
        unionRects(rects),
        enriched.anchor.ink,
      );
    }
    result.push({
      kind,
      ...enriched,
      color,
      note,
      zotero: {
        library,
        attachmentKey,
        key,
        part,
        type,
        sourceHash,
        original: data,
        importedNote: note,
        importedColor: color,
      },
    });
  }
  return result;
}

export async function importZoteroAnnotations(
  store,
  doc,
  items,
  { library, attachmentKey, source, warnings = [] },
) {
  const report = {
    source,
    added: 0,
    updated: 0,
    unchanged: 0,
    preserved: 0,
    skipped: 0,
    warnings: [...warnings],
  };
  const converted = [];
  for (const item of items) {
    try {
      converted.push(
        ...(await convert(
          doc.pdfPath,
          item,
          library,
          attachmentKey,
          doc.customOutline,
        )),
      );
    } catch (error) {
      report.skipped++;
      report.warnings.push(
        `Annotation ${item.key || item.data?.key || "unknown"}: ${error.message}`,
      );
    }
  }
  await store.verifySource(doc.document.id);
  await store.mutate(doc.document.id, (current) => {
    for (const incoming of converted) {
      const z = incoming.zotero;
      const matches = (part) =>
        part.zotero?.library === library &&
        part.zotero.attachmentKey === attachmentKey &&
        part.zotero.key === z.key &&
        part.zotero.part === z.part;
      const existing = current.annotations.find((annotation) =>
        annotationParts(annotation).some(matches),
      );
      if (existing?.parts) {
        const part = existing.parts.find(matches);
        if (part.zotero.sourceHash === z.sourceHash) report.unchanged++;
        else {
          part.zotero.latest = z.original;
          report.preserved++;
        }
        continue;
      }
      if (existing) {
        if (existing.zotero.sourceHash === z.sourceHash) {
          report.unchanged++;
          continue;
        }
        if (
          existing.note !== existing.zotero.importedNote ||
          existing.color !== existing.zotero.importedColor ||
          existing.version !== 1 ||
          existing.resolved ||
          existing.threads.some((t) => t.messages.length)
        ) {
          existing.zotero.latest = z.original;
          report.preserved++;
          continue;
        }
        Object.assign(existing, incoming, {
          updatedAt: new Date().toISOString(),
        });
        report.updated++;
      } else {
        const time = new Date().toISOString();
        const thread = {
          id: randomUUID(),
          version: 1,
          createdAt: time,
          messages: [],
        };
        current.annotations.push({
          ...incoming,
          id: randomUUID(),
          version: 1,
          resolved: false,
          createdAt: time,
          updatedAt: time,
          activeThreadId: thread.id,
          threads: [thread],
        });
        report.added++;
      }
    }
    if (report.preserved)
      report.warnings.push(
        `${report.preserved} changed Zotero annotations have Paperbraid edits or discussions. Your Paperbraid versions were kept; the latest Zotero content is saved with each annotation.`,
      );
    current.document.zotero = {
      ...current.document.zotero,
      annotationImport: { ...report, at: new Date().toISOString() },
    };
  });
  return { ...(await store.detail(doc.document.id)), zoteroImport: report };
}
