import test from "node:test";
import assert from "node:assert/strict";
import {
  fitPageScale,
  readingPosition,
  readingScroll,
} from "../shared/reading-position.js";

test("fit width fills wide and narrow viewports without an arbitrary zoom cap", () => {
  for (const available of [150, 620, 1199, 2500]) {
    assert.ok(Math.abs(612 * fitPageScale(612, available) - available) < 1e-9);
  }
  assert.ok(fitPageScale(612, 1199) > 1.6);
  assert.ok(fitPageScale(612, 150) < 0.3);
});

test("portrait, landscape, and differently sized pages each fit the same available width", () => {
  for (const width of [612, 792, 1200, 400]) {
    assert.ok(Math.abs(width * fitPageScale(width, 1199) - 1199) < 1e-9);
  }
});

test("resizing and zooming preserve the same point on a later page", () => {
  const viewport = { top: 158, left: 230, width: 860 };
  const current = { top: 8950, left: 75 };
  const position = { page: 10, x: 0.42, y: 0.37 };
  for (const scale of [0.6, 0.9, 1.3, 2.5]) {
    const width = 612 * scale,
      height = 792 * scale;
    const page = {
      number: 10,
      top: viewport.top + 30 + 9 * (height + 34) - current.top,
      left: viewport.left + 40 - current.left,
      width,
      height,
    };
    page.bottom = page.top + height;
    const next = readingScroll(position, page, viewport, current);
    const moved = {
      ...page,
      top: page.top - (next.top - current.top),
      bottom: page.bottom - (next.top - current.top),
      left: page.left - (next.left - current.left),
    };
    const restored = readingPosition([moved], viewport);
    assert.equal(restored.page, 10);
    assert.ok(Math.abs(restored.y - position.y) < 1e-10);
    assert.ok(Math.abs(restored.x - position.x) < 1e-10);
  }
});

test("reading position follows manual scrolling, including the gap before a page", () => {
  const pages = [
    { number: 7, top: -680, bottom: 112, left: 100, width: 612, height: 792 },
    { number: 8, top: 146, bottom: 938, left: 100, width: 612, height: 792 },
  ];
  const position = readingPosition(pages, { top: 100, left: 60, width: 700 });
  assert.equal(position.page, 8);
  assert.ok(position.y < 0);
  assert.equal(readingPosition([], { top: 0, left: 0, width: 700 }), null);
});
