import React, { useLayoutEffect, useRef, useState } from "react";

const storageKey = "paperbraid-annotation-width";
const minWidth = 280;
const minReaderWidth = 310;

function savedWidth() {
  try {
    const width = Number(localStorage.getItem(storageKey));
    if (Number.isFinite(width) && width >= minWidth) return width;
  } catch {}
  return null;
}

export default function AnnotationSidebar({ children, leftOpen, onResizing }) {
  const panel = useRef(null);
  const drag = useRef(null);
  const [preferred, setPreferred] = useState(savedWidth);
  const [preview, setPreview] = useState(null);
  const [limits, setLimits] = useState({ initial: 350, max: 350 });
  const clamp = (value) => Math.max(minWidth, Math.min(limits.max, Math.round(value)));
  const width = clamp(preview ?? preferred ?? limits.initial);
  const resizing = preview !== null;

  useLayoutEffect(() => {
    const body = panel.current.parentElement;
    const measure = () => {
      const style = getComputedStyle(body);
      const left = leftOpen ? parseFloat(style.getPropertyValue("--sidebar")) : 0;
      const available = body.clientWidth - left;
      setLimits({
        initial: parseFloat(style.getPropertyValue("--annotations")),
        max: Math.max(minWidth, Math.min(available - minReaderWidth, Math.floor(available * 0.6))),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [leftOpen]);

  useLayoutEffect(() => {
    if (!resizing) return;
    onResizing(true);
    return () => onResizing(false);
  }, [resizing, onResizing]);

  function save(value) {
    setPreferred(value);
    try {
      if (value === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, String(value));
    } catch {}
  }

  function cancelDrag() {
    drag.current = null;
    setPreview(null);
  }

  function onKeyDown(event) {
    if (drag.current) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.currentTarget.releasePointerCapture(drag.current.id);
        cancelDrag();
      }
      return;
    }
    switch (event.key) {
      case "ArrowLeft": save(clamp(width + 16)); break;
      case "ArrowRight": save(clamp(width - 16)); break;
      case "Home": save(minWidth); break;
      case "End": save(limits.max); break;
      case "Enter": save(null); break;
      default: return;
    }
    event.preventDefault();
  }

  return (
    <aside className="right-sidebar" id="annotations" aria-label="Annotations" ref={panel} style={{ width }}>
      <div
        className="annotation-divider"
        role="separator"
        tabIndex={0}
        aria-label="Resize annotations"
        aria-controls="annotations"
        aria-orientation="vertical"
        aria-valuemin={minWidth}
        aria-valuemax={limits.max}
        aria-valuenow={width}
        aria-valuetext={`${width} pixels`}
        title="Drag to resize annotations. Double-click to reset."
        onKeyDown={onKeyDown}
        onDoubleClick={() => save(null)}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, width };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (start?.id !== event.pointerId || (!resizing && start.x === event.clientX)) return;
          setPreview(clamp(start.width + start.x - event.clientX));
        }}
        onPointerUp={(event) => {
          const start = drag.current;
          if (start?.id !== event.pointerId) return;
          if (resizing || start.x !== event.clientX) save(clamp(start.width + start.x - event.clientX));
          cancelDrag();
        }}
        onLostPointerCapture={cancelDrag}
      />
      {children}
    </aside>
  );
}
