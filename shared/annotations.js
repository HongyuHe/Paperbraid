export const MAX_ANNOTATION_PARTS = 50;

export function annotationParts(annotation) {
  if (annotation.parts?.length) return annotation.parts;
  return [
    {
      id: annotation.id || "selection",
      kind: annotation.kind,
      anchor: annotation.anchor,
      context: annotation.context || {},
      ...(annotation.preview ? { preview: annotation.preview } : {}),
      ...(annotation.zotero ? { zotero: annotation.zotero } : {}),
    },
  ];
}

export function threadParts(annotation, thread) {
  const parts = annotationParts(annotation);
  return thread?.partIds
    ? parts.filter((part) => thread.partIds.includes(part.id))
    : parts;
}

export function annotationPages(annotation) {
  return [
    ...new Set(annotationParts(annotation).map((part) => part.anchor.page)),
  ].sort((a, b) => a - b);
}

export function selectionLabel(annotation) {
  const pages = annotationPages(annotation);
  return `${pages.length === 1 ? "Page" : "Pages"} ${pages.join(", ")}`;
}
