import React, { useLayoutEffect, useRef, useState } from "react";
import { Check, Copy, Save } from "lucide-react";

import { highlightColors } from "../shared/colors.js";
export { colorValues } from "../shared/colors.js";

export default function SelectionColors({
  container,
  anchor,
  scale,
  color,
  onChange,
  onSave,
  onCopy,
  disabled,
}) {
  const activeColor = color === "pink" ? "red" : color;
  const canSave = Boolean(onSave);
  const canCopy = Boolean(onCopy);
  const toolbar = useRef(null);
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => {
    const page = container.current;
    const reader = page?.closest(".reader-scroll");
    if (!reader) return;
    function update() {
      const bounds = page.getBoundingClientRect();
      const viewport = reader.getBoundingClientRect();
      const visible = anchor.rects
        .map((rect) => ({
          left: bounds.left + rect.x * bounds.width,
          right: bounds.left + (rect.x + rect.width) * bounds.width,
          top: bounds.top + rect.y * bounds.height,
          bottom: bounds.top + (rect.y + rect.height) * bounds.height,
        }))
        .filter(
          (rect) =>
            rect.bottom > viewport.top &&
            rect.top < viewport.bottom &&
            rect.right > viewport.left &&
            rect.left < viewport.right,
        );
      const rect = visible.at(-1);
      if (!rect) return setPosition(null);
      const { width, height } = toolbar.current.getBoundingClientRect();
      const minLeft = Math.max(bounds.left, viewport.left) + 8;
      const maxLeft = Math.min(bounds.right, viewport.right) - width - 8;
      const minTop = Math.max(bounds.top, viewport.top) + 8;
      const maxTop = Math.min(bounds.bottom, viewport.bottom) - height - 8;
      const left = Math.max(
        minLeft,
        Math.min((rect.left + rect.right - width) / 2, maxLeft),
      );
      const below = rect.bottom + 8;
      const top = Math.max(
        minTop,
        Math.min(below <= maxTop ? below : rect.top - height - 8, maxTop),
      );
      setPosition({ left: left - bounds.left, top: top - bounds.top });
    }
    update();
    reader.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const observer = new ResizeObserver(update);
    observer.observe(page);
    observer.observe(reader);
    observer.observe(toolbar.current);
    return () => {
      reader.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, [container, anchor, scale, canSave, canCopy]);
  return (
    <div
      ref={toolbar}
      className="selection-toolbar"
      role="toolbar"
      aria-label="Highlight colors"
      style={position || { visibility: "hidden", top: 0, left: 0 }}
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onPointerMove={(event) => event.stopPropagation()}
      onMouseUp={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="color-picker" role="group" aria-label="Highlight color">
        {Object.entries(highlightColors).map(([name, value]) => (
          <button
            type="button"
            key={name}
            aria-label={`${name} highlight`}
            aria-pressed={activeColor === name}
            title={name}
            disabled={disabled}
            style={{ background: value }}
            className={name === activeColor ? "active" : ""}
            onClick={() => onChange(name)}
          >
            {name === activeColor && <Check size={12} />}
          </button>
        ))}
      </div>
      {canCopy && (
        <button type="button" className="selection-action" aria-label="Copy selected text" title="Copy selected text" onClick={onCopy}>
          <Copy size={14} />
        </button>
      )}
      {canSave && (
        <button
          type="button"
          className="selection-action save-highlight"
          aria-label="Save highlight"
          title="Save highlight"
          disabled={disabled}
          onClick={onSave}
        >
          <Save size={15} />
        </button>
      )}
    </div>
  );
}
