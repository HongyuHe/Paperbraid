const inset = 32;

export function fitPageScale(pageWidth, availableWidth) {
  return Math.max(1, availableWidth) / Math.max(1, pageWidth);
}

export function readingPosition(pages, viewport) {
  const screenY = viewport.top + inset;
  const page = pages.find((page) => page.bottom > screenY) || pages.at(-1);
  if (!page?.height || !page.width) return null;
  return {
    page: page.number,
    y: (screenY - page.top) / page.height,
    x: (viewport.left + viewport.width / 2 - page.left) / page.width,
  };
}

export function readingScroll(position, page, viewport, current) {
  return {
    top:
      current.top + page.top - viewport.top + position.y * page.height - inset,
    left:
      current.left +
      page.left -
      viewport.left +
      (position.x ?? 0.5) * page.width -
      viewport.width / 2,
  };
}
