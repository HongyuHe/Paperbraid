import { clampRect, unionRects } from "../shared/geometry.js";
import { referenceMatches } from "../shared/references.js";

function sectionForLabel(label, outline, page) {
  const number = label.match(/(?:§|\b(?:section|sect|sec)\.?)\s*(\d+(?:\.\d+)*)/i)?.[1];
  return outline.find((entry) => entry.page === page && (
    entry.title.toLowerCase() === label.toLowerCase() ||
    (number && entry.title.match(/^\d+(?:\.\d+)*/)?.[0] === number)
  ));
}

function textLine(items, { x = 0.5, y }) {
  const row = items
    .map((item) => item.rect)
    .filter((r) => y >= r.y - 0.003 && y < r.y + r.height)
    .sort((a, b) => a.x - b.x);
  const at = row.findIndex((r) => x >= r.x - 0.003 && x <= r.x + r.width);
  if (at < 0) return null;

  // PDF headings can split into several runs, even within one word.
  const connected = (a, b) =>
    b.x - (a.x + a.width) < 0.02 &&
    Math.abs(a.y - b.y) < Math.min(a.height, b.height) * 0.45;
  let start = at, end = at;
  while (start > 0 && connected(row[start - 1], row[start])) start--;
  while (end + 1 < row.length && connected(row[end], row[end + 1])) end++;
  return unionRects(row.slice(start, end + 1));
}

export function answerReferenceRect(jump, index, outline) {
  const { page, x, y, flashLabel } = jump;
  const targets = (index.references?.targets || []).filter((t) => t.page === page && t.rect);
  let point = jump;
  if (y === 0 && x === 0.5) {
    const [match] = referenceMatches(flashLabel, targets);
    if (match) return targets.find((t) => t.id === match.targetIds[0]).rect;
    point = sectionForLabel(flashLabel, outline, page);
    if (!point?.y) return null;
  } else {
    // Paperbraid links round normalized PDF coordinates to four decimals.
    const target = targets.find(({ rect }) =>
      Math.abs(rect.x - x) < 0.0001 && Math.abs(rect.y - y) < 0.0001);
    if (target) return target.rect;
  }

  const line = textLine(index.pages[page - 1].items, point);
  if (line) return line;
  const band = !point.x || point.x === 0.5;
  return clampRect({
    x: band ? 0.025 : point.x - 0.07,
    y: point.y - 0.008,
    width: band ? 0.95 : 0.14,
    height: 0.024,
  });
}
