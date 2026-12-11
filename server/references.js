import {
  clampRect,
  unionRects,
  normalizeText,
  overlap,
} from "../shared/geometry.js";
import { referenceMatches } from "../shared/references.js";

const cache = new WeakMap();
const margin = 0.012;
const pad = (rect, amount = 0.008) => {
  const x = Math.max(0, rect.x - amount),
    y = Math.max(0, rect.y - amount);
  return clampRect({
    x,
    y,
    width: rect.x + rect.width + amount - x,
    height: rect.y + rect.height + amount - y,
  });
};
const contains = (rect, x, y) =>
  x >= rect.x - 0.02 &&
  x <= rect.x + rect.width + 0.02 &&
  y >= rect.y - 0.02 &&
  y <= rect.y + rect.height + 0.02;

function partsFor(lines) {
  const groups = [];
  for (const line of lines) {
    let group = groups.at(-1);
    if (
      !group ||
      group.page !== line.page ||
      line.rect.y < group.lastY - 0.02 ||
      Math.abs(group.x - line.rect.x) > 0.22
    ) {
      group = {
        page: line.page,
        x: line.rect.x,
        lastY: line.rect.y,
        rects: [],
      };
      groups.push(group);
    }
    group.rects.push(line.rect);
    group.lastY = line.rect.y;
  }
  return groups.map((g) => ({
    page: g.page,
    rect: pad(unionRects(g.rects), 0.002),
  }));
}

function captionLines(page, line) {
  const rows = [];
  for (const item of page.items
    .filter(
      (i) =>
        i.rect.y > line.rect.y + 0.006 &&
        i.rect.y < line.rect.y + 0.1 &&
        i.rect.x >= line.left - 0.005 &&
        i.rect.x + i.rect.width <= line.right + 0.015 &&
        Math.abs(i.font - line.font) < 2.2,
    )
    .sort((a, b) => a.rect.y - b.rect.y)) {
    let row = rows.find((r) => Math.abs(r[0].rect.y - item.rect.y) < 0.004);
    if (!row) rows.push((row = []));
    row.push(item);
  }
  const aligned = rows.map((row) => ({
    text: row
      .sort((a, b) => a.rect.x - b.rect.x)
      .map((i) => i.text)
      .join(" "),
    rect: unionRects(row.map((i) => i.rect)),
  }));
  const lines = [line];
  for (const l of aligned) {
    const prev = lines.at(-1);
    if (
      l.rect.y - prev.rect.y > prev.rect.height * 1.9 ||
      /[.!?]$/.test(prev.text) ||
      /^(?:Figure|Fig\.|Table|\d+\s+[A-Z])/.test(l.text)
    )
      break;
    lines.push(l);
  }
  return lines;
}

function visualTarget(page, line, type, number) {
  const caption = captionLines(page, line);
  const box = unionRects(caption.map((l) => l.rect));
  const left = line.left;
  const right = line.right;
  let top = Math.max(0.035, line.rect.y - (type === "equation" ? 0.12 : 0.48));
  const bodyAbove = page.lines.filter(
    (l) =>
      l.rect.y < line.rect.y - 0.02 &&
      l.rect.y > top &&
      l.rect.x >= left - 0.01 &&
      l.rect.x + l.rect.width <= right + 0.02 &&
      (l.text.length > 60 ||
        l.text.split(/\s+/).length >= 9 ||
        /^(?:Figure|Fig\.|Table)\s*\d+[:.]/i.test(l.text)),
  );
  if (bodyAbove.length)
    top = Math.max(...bodyAbove.map((l) => l.rect.y + l.rect.height)) + margin;
  const rect = pad({
    x: left,
    y: Math.min(top, line.rect.y - 0.02),
    width: right - left,
    height: box.y + box.height - Math.min(top, line.rect.y - 0.02),
  });
  return {
    id: `${type}:${number}`,
    type,
    number,
    label: `${type[0].toUpperCase() + type.slice(1)} ${number}`,
    page: page.number,
    rect,
    captionRect: box,
    text: normalizeText(caption.map((l) => l.text).join("\n")),
    parts: [{ page: page.number, rect }],
  };
}

function visualLabels(page) {
  const pattern =
    /^(Figure|Fig\.|Table|Equation)\s*([A-Z]?\d+(?:\.\d+)*[a-z]?)\s*[:.]\s*/i;
  const starts = page.items.flatMap((item) => {
    if (pattern.test(item.text)) return [item];
    if (
      !/^(Figure|Fig\.|Table|Equation)(?:\s*[A-Z]?\d+(?:\.\d+)*[a-z]?)?\s*$/i.test(
        item.text,
      )
    )
      return [];
    const neighbors = page.items
      .filter(
        (i) =>
          i.rect.x >= item.rect.x + item.rect.width - 0.001 &&
          Math.abs(i.rect.y - item.rect.y) < 0.004,
      )
      .sort((a, b) => a.rect.x - b.rect.x)
      .slice(0, 3);
    const parts = [item];
    for (const next of neighbors) {
      const previous = parts.at(-1);
      if (next.rect.x - previous.rect.x - previous.rect.width > 0.035) break;
      parts.push(next);
      const text = parts.map((i) => i.text).join(" ");
      if (pattern.test(text))
        return [{ ...item, text, rect: unionRects(parts.map((i) => i.rect)) }];
    }
    return [];
  });
  return starts.map((item) => {
    const neighbors = starts.filter(
      (i) => i !== item && Math.abs(i.rect.y - item.rect.y) < 0.004,
    );
    const next = neighbors
      .filter((i) => i.rect.x > item.rect.x)
      .sort((a, b) => a.rect.x - b.rect.x)[0];
    let right = next ? next.rect.x - 0.015 : item.rect.x > 0.48 ? 0.93 : 0.49;
    const originalLine = page.lines.find(
      (l) =>
        l.text.startsWith(item.text) &&
        Math.abs(l.rect.y - item.rect.y) < 0.004,
    );
    if (!neighbors.length && originalLine?.rect.width > 0.57) right = 0.93;
    const row = page.items.filter(
      (i) =>
        Math.abs(i.rect.y - item.rect.y) < 0.004 &&
        i.rect.x >= item.rect.x - 0.004 &&
        i.rect.x < right,
    );
    const rect = unionRects(row.map((i) => i.rect));
    return {
      text: row
        .sort((a, b) => a.rect.x - b.rect.x)
        .map((i) => i.text)
        .join(" "),
      rect,
      font: item.font,
      left: Math.max(0, item.rect.x - 0.012),
      right,
    };
  });
}

async function destination(pdf, value) {
  const dest =
    typeof value === "string" ? await pdf.getDestination(value) : value;
  if (!dest || dest[0] === undefined) return null;
  const index =
    typeof dest[0] === "number" ? dest[0] : await pdf.getPageIndex(dest[0]);
  const page = await pdf.getPage(index + 1);
  const viewport = page.getViewport({ scale: 1 });
  const mode = dest[1]?.name;
  const left =
    (mode === "XYZ" || mode === "FitR") && Number.isFinite(dest[2])
      ? dest[2]
      : page.view[0];
  const top =
    mode === "FitR"
      ? dest[5]
      : mode === "XYZ"
        ? dest[3]
        : mode === "FitH" || mode === "FitBH"
          ? dest[2]
          : page.view[3];
  const [x, y] = viewport.convertToViewportPoint(
    left,
    Number.isFinite(top) ? top : page.view[3],
  );
  return { page: index + 1, x: x / viewport.width, y: y / viewport.height };
}

export function buildReferences(paper) {
  if (!cache.has(paper)) {
    const promise = build(paper);
    cache.set(paper, promise);
    promise.catch(() => cache.delete(paper));
  }
  return cache.get(paper);
}

async function build(paper) {
  const targets = [],
    links = [];
  const lines = paper.pages.flatMap((p) =>
    p.lines
      .filter((l) => l.rect.y > 0.025 && l.rect.y < 0.935)
      .map((l) => ({ ...l, page: p.number })),
  );
  const start = lines.findIndex((l) =>
    /^(?:\d+\.?\s+)?(?:references|bibliography)$/i.test(l.text.trim()),
  );
  let reference = null;
  const finish = () => {
    if (!reference) return;
    const parts = partsFor(reference.lines);
    targets.push({
      id: `citation:${reference.number}`,
      type: "citation",
      number: reference.number,
      label: `Reference [${reference.number}]`,
      text: normalizeText(reference.lines.map((l) => l.text).join("\n")),
      page: parts[0].page,
      rect: parts[0].rect,
      parts,
    });
    reference = null;
  };
  if (start >= 0)
    for (const line of lines.slice(start + 1)) {
      if (
        /^(?:appendix\b|[A-Z](?:\.\d+)*\.?\s+[A-Z])/.test(line.text) &&
        paper.pages[line.page - 1].paragraphs.some(
          (p) => p.heading && Math.abs(p.rect.y - line.rect.y) < 0.002,
        )
      )
        break;
      const label = line.text.match(/^\[(\d+[a-z]?)\]\s*|^(\d+)\.\s+(?=[A-Z])/);
      if (label) {
        finish();
        reference = { number: label[1] || label[2], lines: [line] };
      } else if (reference) reference.lines.push(line);
    }
  finish();
  for (const page of paper.pages)
    for (const line of visualLabels(page)) {
      const label = line.text.match(
        /^(Figure|Fig\.|Table|Equation)\s*([A-Z]?\d+(?:\.\d+)*[a-z]?)\s*[:.]\s*/i,
      );
      if (label) {
        const type = /^fig/i.test(label[1])
          ? "figure"
          : /^eq/i.test(label[1])
            ? "equation"
            : "table";
        if (!targets.some((t) => t.id === `${type}:${label[2]}`))
          targets.push(visualTarget(page, line, type, label[2]));
      }
    }
  for (const page of paper.pages)
    for (const line of page.lines) {
      const equation = line.text.match(/\((\d+(?:\.\d+)*[a-z]?)\)\s*$/i);
      if (
        equation &&
        (line.text.trim() === equation[0] || /[=∑∀∈≤≥]/.test(line.text))
      ) {
        const number = equation[1];
        if (!targets.some((t) => t.id === `equation:${number}`)) {
          const x = line.rect.x > 0.5 ? 0.51 : 0.07;
          const rect = pad({
            x,
            y: Math.max(0, line.rect.y - 0.06),
            width: (x > 0.5 ? 0.93 : 0.49) - x,
            height: line.rect.height + 0.08,
          });
          targets.push({
            id: `equation:${number}`,
            type: "equation",
            number,
            label: `Equation ${number}`,
            page: page.number,
            rect,
            captionRect: line.rect,
            text: "",
            parts: [{ page: page.number, rect }],
          });
        }
      }
    }
  const rawLinks = [];
  for (const info of paper.pages) {
    const page = await paper.pdf.getPage(info.number);
    const viewport = page.getViewport({ scale: 1 });
    for (const annotation of await page.getAnnotations({ intent: "display" })) {
      if (annotation.subtype !== "Link" || !annotation.dest) continue;
      try {
        const dest = await destination(paper.pdf, annotation.dest);
        if (!dest) continue;
        const [x1, y1] = viewport.convertToViewportPoint(
          annotation.rect[0],
          annotation.rect[1],
        );
        const [x2, y2] = viewport.convertToViewportPoint(
          annotation.rect[2],
          annotation.rect[3],
        );
        const rect = clampRect({
          x: Math.min(x1, x2) / viewport.width,
          y: Math.min(y1, y2) / viewport.height,
          width: Math.abs(x1 - x2) / viewport.width,
          height: Math.abs(y1 - y2) / viewport.height,
        });
        rawLinks.push({
          page: info.number,
          rects: [rect],
          dest,
          name: typeof annotation.dest === "string" ? annotation.dest : "",
        });
      } catch {}
    }
  }
  const citationDestinations = [
    ...new Map(
      rawLinks.filter((l) => /^cite[.:]/i.test(l.name)).map((l) => [l.name, l]),
    ).values(),
  ];
  const citationStarts = citationDestinations
    .map((link) => {
      let best = Infinity,
        at = -1;
      lines.forEach((line, i) => {
        if (line.page !== link.dest.page) return;
        const dy = line.rect.y - link.dest.y;
        const distance =
          Math.abs(dy) +
          (dy < -0.02 ? 1 : 0) +
          Math.abs(line.rect.x - link.dest.x);
        if (distance < best) {
          best = distance;
          at = i;
        }
      });
      return { ...link, at };
    })
    .filter((l) => l.at >= 0)
    .sort((a, b) => a.at - b.at);
  citationStarts.forEach((link, i) => {
    if (
      targets.some(
        (t) =>
          t.type === "citation" &&
          t.parts.some(
            (p) =>
              p.page === link.dest.page &&
              contains(p.rect, link.dest.x, link.dest.y),
          ),
      )
    )
      return;
    const next =
      citationStarts[i + 1]?.at ?? Math.min(lines.length, link.at + 30);
    const entry = [];
    for (const line of lines.slice(link.at, next)) {
      if (
        entry.length &&
        (/^(?:appendix|references|bibliography)\b/i.test(line.text) ||
          paper.pages[line.page - 1].paragraphs.some(
            (p) => p.heading && Math.abs(p.rect.y - line.rect.y) < 0.002,
          ))
      )
        break;
      entry.push(line);
    }
    if (!entry.length) return;
    const parts = partsFor(entry);
    const number = link.name.replace(/^cite[.:]/i, "");
    targets.push({
      id: `citation:${number}`,
      type: "citation",
      number,
      label: "Reference",
      text: normalizeText(entry.map((l) => l.text).join("\n")),
      page: parts[0].page,
      rect: parts[0].rect,
      parts,
      destination: link.name,
    });
  });
  for (const link of rawLinks) {
    const type = /^cite[.:]/i.test(link.name)
      ? "citation"
      : /^figure[.:]/i.test(link.name)
        ? "figure"
        : /^equation[.:]/i.test(link.name)
          ? "equation"
          : /^table[.:]/i.test(link.name)
            ? "table"
            : null;
    if (!type) {
      links.push({
        page: link.page,
        rects: link.rects,
        targetIds: [],
        source: "pdf",
        destination: link.dest,
      });
      continue;
    }
    const candidates = targets.filter(
      (t) => t.type === type && t.parts.some((p) => p.page === link.dest.page),
    );
    let target = candidates.find((t) => t.destination === link.name);
    if (!target && type === "citation")
      target = [...candidates].sort((a, b) => {
        const distance = (t) =>
          Math.min(
            ...t.parts
              .filter((p) => p.page === link.dest.page)
              .map((p) => {
                const dy = p.rect.y - link.dest.y;
                return (
                  Math.abs(dy) +
                  (dy < -0.02 ? 0.5 : 0) +
                  Math.abs(p.rect.x - link.dest.x) * 2
                );
              }),
          );
        return distance(a) - distance(b);
      })[0];
    if (!target && type && candidates.length)
      target = candidates.sort((a, b) => {
        const distance = (t) => {
          const dy = (t.captionRect || t.rect).y - link.dest.y;
          return (
            Math.abs(dy) +
            (dy < -0.03 ? 1 : 0) +
            Math.abs(t.rect.x - link.dest.x) * 2
          );
        };
        return distance(a) - distance(b);
      })[0];
    if (target) {
      if (
        type &&
        type !== "citation" &&
        link.dest.y < target.captionRect?.y &&
        link.dest.y > target.captionRect.y - 0.6
      ) {
        const bottom = target.rect.y + target.rect.height;
        target.rect.y = Math.max(0, link.dest.y - margin);
        target.rect.height = bottom - target.rect.y;
      }
      links.push({
        page: link.page,
        rects: link.rects,
        targetIds: [target.id],
        source: "pdf",
        destination: link.dest,
      });
    } else {
      links.push({
        page: link.page,
        rects: link.rects,
        targetIds: [],
        source: "pdf",
        destination: link.dest,
      });
    }
  }
  for (const page of paper.pages)
    for (const line of page.lines) {
      for (const match of referenceMatches(line.text, targets)) {
        const targetIds = match.targetIds.filter((id) => {
          const target = targets.find((t) => t.id === id);
          const parts =
            target.type === "citation"
              ? target.parts
              : [
                  {
                    page: target.page,
                    rect: target.captionRect || target.rect,
                  },
                ];
          return !parts.some(
            (p) =>
              p.page === page.number &&
              overlap(p.rect, line.rect) >
                line.rect.width * line.rect.height * 0.5,
          );
        });
        if (!targetIds.length) continue;
        const rect = {
          ...line.rect,
          x: line.rect.x + (line.rect.width * match.start) / line.text.length,
          width:
            (line.rect.width * (match.end - match.start)) / line.text.length,
        };
        links.push({
          page: page.number,
          rects: [rect],
          targetIds,
          source: "text",
        });
      }
    }
  return { targets, links };
}
