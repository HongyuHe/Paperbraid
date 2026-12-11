import { projectResponse, RESPONSE_COORDINATES } from "../shared/response-selections.js";

export function responseProjection(root) {
  return projectResponse(root, {
    tag: (node) => node.nodeType === Node.ELEMENT_NODE ? node.tagName.toLowerCase() : "",
    classes: (node) => node.nodeType === Node.ELEMENT_NODE ? [...node.classList] : [],
    text: (node) => node.nodeType === Node.TEXT_NODE ? node.data : null,
    children: (node) => [...node.childNodes],
    math: (node) => node.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? null,
    alt: (node) => node.getAttribute("alt"),
  });
}

export function selectionInResponse(root, range) {
  const { text, segments } = responseProjection(root);
  let start;
  let end;
  for (const segment of segments) {
    const { node, atomic } = segment;
    if (!range.intersectsNode(node)) continue;
    let from = 0;
    let to = segment.end - segment.start;
    if (!atomic) {
      const before = range.comparePoint(node, 0);
      const after = range.comparePoint(node, node.length);
      if (before > 0 || after < 0) continue;
      from = range.startContainer === node ? range.startOffset : before < 0 ? node.length : 0;
      to = range.endContainer === node ? range.endOffset : after > 0 ? 0 : node.length;
    }
    if (to <= from) continue;
    start ??= segment.start + from;
    end = segment.start + to;
  }
  if (start === undefined) return null;
  const value = text.slice(start, end);
  start += value.length - value.trimStart().length;
  end -= value.length - value.trimEnd().length;
  if (end <= start) return null;
  return { coordinateSpace: RESPONSE_COORDINATES, start, end, text: text.slice(start, end) };
}

export function rangeForResponse(root, selection) {
  const { text, segments } = responseProjection(root);
  let { start, end } = selection;
  if (text.slice(start, end) !== selection.text) return null;
  const first = segments.find((segment) => segment.end > start);
  const last = [...segments].reverse().find((segment) => segment.start < end);
  if (!first || !last) return null;
  const range = document.createRange();
  if (first.atomic) range.setStartBefore(first.node);
  else range.setStart(first.node, Math.max(0, start - first.start));
  if (last.atomic) range.setEndAfter(last.node);
  else range.setEnd(last.node, Math.min(last.node.length, end - last.start));
  return range;
}

export async function hashResponse(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}
