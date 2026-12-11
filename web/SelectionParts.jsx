import React from "react";
import { X } from "lucide-react";
import { colorValues } from "./ColorPicker.jsx";
import { selectionText } from "../shared/selection-text.js";

export default function SelectionParts({
  parts,
  color,
  onJump,
  onRemove,
  onDescription,
  lockedCount = 0,
}) {
  return (
    <div className="selection-parts">
      {parts.map((part, index) => {
        const preview =
          part.preview ||
          (part.anchor.image &&
            `data:${part.anchor.image.mimeType};base64,${part.anchor.image.data}`);
        return (
          <section className="selection-part" key={part.id || index}>
            <div className="selection-part-heading">
              <button
                className="anchor-jump"
                onClick={() =>
                  onJump?.(part.anchor.page, part.anchor.rects[0].y)
                }
              >
                {parts.length > 1 && `Selection ${index + 1} · `}Page{" "}
                {part.anchor.page}
                <span> · {part.kind === "region" ? "Region" : "Text"}</span>
              </button>
              {onRemove && index >= lockedCount && parts.length > 1 && (
                <button
                  className="icon-button"
                  aria-label={`Remove selection ${index + 1}`}
                  title="Remove selection"
                  onClick={() => onRemove(index)}
                >
                  <X size={14} />
                </button>
              )}
            </div>
            {preview ? (
              <img
                className="region-preview"
                src={preview}
                alt={`Selection ${index + 1} on page ${part.anchor.page}`}
              />
            ) : (
              <blockquote
                className="source-quote"
                style={{ borderColor: colorValues[color] || color }}
              >
                {selectionText(part) || "Selected region"}
              </blockquote>
            )}
            {part.kind === "region" && onDescription && index >= lockedCount ? (
              <label className="part-description">
                Region description <span className="muted">optional</span>
                <input
                  className="full-input"
                  value={part.anchor.description || ""}
                  onChange={(event) => onDescription(index, event.target.value)}
                />
              </label>
            ) : (
              part.anchor.description && (
                <p className="region-description">{part.anchor.description}</p>
              )
            )}
            {part.zotero?.latest && (
              <details className="zotero-update">
                <summary>Updated in Zotero · Paperbraid selection kept</summary>
                <p>{part.zotero.latest.annotationText}</p>
                <p>
                  {part.zotero.latest.annotationComment ||
                    "No comment in Zotero."}
                </p>
              </details>
            )}
          </section>
        );
      })}
    </div>
  );
}
