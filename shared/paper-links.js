export function paperLocationHref(paperId, { page, y, x }) {
  const params = new URLSearchParams({ paper: paperId, page: String(page) });
  for (const [key, value] of [["y", y], ["x", x]]) {
    if (Number.isFinite(value) && value >= 0 && value <= 1) {
      params.set(key, String(Number(value.toFixed(4))));
    }
  }
  return `/?${params}`;
}

export function readPaperLocation(params) {
  const page = Number(params.get("page"));
  if (!Number.isSafeInteger(page) || page < 1) return null;
  const coordinate = (key, fallback) => {
    const text = params.get(key);
    const value = text?.trim() ? Number(text) : NaN;
    return value >= 0 && value <= 1 ? value : fallback;
  };
  return { page, y: coordinate("y", 0), x: coordinate("x", 0.5) };
}

export function readPaperLink(href, origin) {
  try {
    const url = new URL(href, origin);
    if (url.origin !== origin || url.pathname !== "/") return null;
    const paperId = url.searchParams.get("paper");
    const position = readPaperLocation(url.searchParams);
    if (!paperId || !/^[\w-]+$/.test(paperId) || !position) return null;
    return { paperId, position };
  } catch {
    return null;
  }
}
