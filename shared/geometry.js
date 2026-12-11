export const unionRects = (rects) => {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  };
};

export function overlap(a, b) {
  return (
    Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  );
}

export function clampRect(r) {
  const x = Math.max(0, Math.min(1, r.x));
  const y = Math.max(0, Math.min(1, r.y));
  return {
    x,
    y,
    width: Math.max(0, Math.min(1 - x, r.width)),
    height: Math.max(0, Math.min(1 - y, r.height)),
  };
}

export function normalizeText(text) {
  return text
    .normalize("NFKC")
    .replace(/\u00ad/g, "")
    .replace(/-\s*\n\s*(?=[a-z])/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
