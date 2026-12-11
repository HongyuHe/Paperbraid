import React from "react";
import { colorValues } from "../shared/colors.js";
import { unionRects } from "../shared/geometry.js";

const position = (rect) => ({
  left: `${rect.x * 100}%`,
  top: `${rect.y * 100}%`,
  width: `${rect.width * 100}%`,
  height: `${rect.height * 100}%`,
});

export default function AnnotationHighlights({ annotations, draftParts, selected }) {
  const draftIds = new Set(draftParts.map((part) => part.id));
  const marks = [
    ...annotations
      .filter((mark) => !draftIds.has(mark.partId || mark.id))
      .map((mark) => ({ ...mark, selected: mark.id === selected })),
    ...draftParts.map((part) => ({
      ...part,
      partId: part.id,
      id: "draft",
      selected: true,
      draft: true,
    })),
  ];
  const textGroups = new Map();
  const otherMarks = [];
  for (const mark of marks) {
    if (mark.kind === "text" && mark.zotero?.type !== "underline") {
      if (!textGroups.has(mark.id))
        textGroups.set(mark.id, { ...mark, pieces: [] });
      textGroups.get(mark.id).pieces.push(mark);
    } else {
      otherMarks.push(mark);
    }
  }
  const rectangles = (mark, bounds) => mark.anchor.rects.map((rect, index) => (
    <div
      key={`${mark.id}-${mark.partId}-${index}`}
      className={`pdf-highlight ${mark.kind} ${mark.zotero?.type || ""} ${mark.selected ? "selected" : ""} ${mark.draft ? "draft" : ""} ${mark.resolved ? "resolved" : ""}`}
      style={{
        ...position(bounds ? {
          x: (rect.x - bounds.x) / bounds.width,
          y: (rect.y - bounds.y) / bounds.height,
          width: rect.width / bounds.width,
          height: rect.height / bounds.height,
        } : rect),
        "--mark-color": colorValues[mark.color] || mark.color,
      }}
    />
  ));
  return (
    <>
      {[...textGroups.values()].map((group) => {
        const bounds = unionRects(group.pieces.flatMap((piece) => piece.anchor.rects));
        return (
        <div
          key={group.id}
          data-annotation-id={group.id}
          className={`text-highlight-group${group.selected ? " selected" : ""}`}
          style={position(bounds)}
        >
          {group.pieces.flatMap((piece) => rectangles(piece, bounds))}
        </div>
        );
      })}
      {otherMarks.flatMap((mark) => rectangles(mark))}
    </>
  );
}
