function textLayer(node) {
  const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  return element?.closest(".textLayer");
}

export function pdfSelectionPages(pages, selection = window.getSelection()) {
  if (!pages || !selection?.rangeCount || selection.isCollapsed) return [];
  const range = selection.getRangeAt(0);
  const start = textLayer(range.startContainer);
  const end = textLayer(range.endContainer);
  if (!start || !end || !pages.contains(start) || !pages.contains(end)) return [];
  if (start === end) return [{ layer: start, range, quote: selection.toString().trim() }];

  const parts = [];
  for (const layer of pages.querySelectorAll(".textLayer")) {
    if (!range.intersectsNode(layer)) continue;
    const slice = range.cloneRange();
    if (layer !== start) slice.setStart(layer, 0);
    if (layer !== end) slice.setEnd(layer, layer.childNodes.length);
    const fragment = slice.cloneContents();
    for (const br of fragment.querySelectorAll("br")) br.replaceWith("\n");
    const quote = fragment.textContent.trim();
    if (quote) parts.push({ layer, range: slice, quote });
  }
  return parts;
}
