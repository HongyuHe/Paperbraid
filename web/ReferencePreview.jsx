import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, X, ArrowUpRight } from "lucide-react";
import { referenceMatches } from "../shared/references.js";
import { overlap } from "../shared/geometry.js";

export function textReferenceLinks(container, targets, page) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let text = "",
    node;
  while ((node = walker.nextNode())) {
    if (!node.textContent) continue;
    if (text) text += " ";
    const start = text.length;
    text += node.textContent;
    nodes.push({ node, start, end: text.length });
  }
  const bounds = container.getBoundingClientRect();
  return referenceMatches(text, targets).flatMap((match) => {
    const first = nodes.find((n) => n.end > match.start);
    const last = nodes.find((n) => n.end >= match.end);
    if (!first || !last) return [];
    const range = document.createRange();
    range.setStart(first.node, Math.max(0, match.start - first.start));
    range.setEnd(last.node, Math.min(last.node.length, match.end - last.start));
    const rects = [...range.getClientRects()]
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({
        x: (r.left - bounds.left) / bounds.width,
        y: (r.top - bounds.top) / bounds.height,
        width: r.width / bounds.width,
        height: r.height / bounds.height,
      }));
    const targetIds = match.targetIds.filter((id) => {
      const target = targets.find((t) => t.id === id);
      const parts =
        target.type === "citation"
          ? target.parts
          : [{ page: target.page, rect: target.captionRect || target.rect }];
      return !parts.some(
        (part) =>
          part.page === page &&
          rects.some(
            (rect) => overlap(part.rect, rect) > rect.width * rect.height * 0.5,
          ),
      );
    });
    return targetIds.length ? [{ page, rects, targetIds, source: "text" }] : [];
  });
}

function Thumbnail({ pdf, part, label }) {
  const canvas = useRef(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false,
      task;
    setError("");
    (async () => {
      const page = await pdf.getPage(part.page);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(
        3,
        1000 / (base.width * part.rect.width),
        1800 / (base.height * part.rect.height),
      );
      const viewport = page.getViewport({ scale });
      const element = canvas.current;
      element.width = Math.max(1, Math.ceil(viewport.width * part.rect.width));
      element.height = Math.max(
        1,
        Math.ceil(viewport.height * part.rect.height),
      );
      task = page.render({
        canvas: element,
        viewport,
        transform: [
          1,
          0,
          0,
          1,
          -part.rect.x * viewport.width,
          -part.rect.y * viewport.height,
        ],
        background: "#ffffff",
      });
      await task.promise;
    })().catch((e) => {
      if (!cancelled && e.name !== "RenderingCancelledException")
        setError("Preview image unavailable. Open the reference on its page.");
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, part]);
  return (
    <div className="reference-thumbnail">
      {error ? (
        <p>{error}</p>
      ) : (
        <canvas
          ref={canvas}
          role="img"
          aria-label={`${label} thumbnail, page ${part.page}`}
        />
      )}
    </div>
  );
}

export default function ReferencePreview({
  preview,
  pdf,
  onEnter,
  onLeave,
  onClose,
  onNavigate,
  uiTextSize,
}) {
  const panel = useRef(null);
  const [position, setPosition] = useState({ left: 12, top: 12 });
  const [copied, setCopied] = useState(null);
  useLayoutEffect(() => {
    const place = () => {
      const rect = panel.current.getBoundingClientRect(),
        anchor = preview.bounds;
      const left = Math.max(
        12,
        Math.min(window.innerWidth - rect.width - 12, anchor.left),
      );
      const below = anchor.bottom + 8;
      const above = anchor.top - rect.height - 8;
      const top =
        below + rect.height < window.innerHeight - 12
          ? below
          : above >= 12
            ? above
            : Math.max(12, window.innerHeight - rect.height - 12);
      setPosition({ left, top });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, [preview]);
  useEffect(() => {
    const keydown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", keydown);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("keydown", keydown);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);
  async function copy(target) {
    try {
      await navigator.clipboard.writeText(target.text);
      setCopied(target.id);
    } catch {
      const text = panel.current.querySelector(
        `[data-reference-text="${CSS.escape(target.id)}"]`,
      );
      if (text) {
        const range = document.createRange();
        range.selectNodeContents(text);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
      }
      setCopied("manual");
    }
  }
  return createPortal(
    <aside
      className="reference-preview"
      ref={panel}
      role="dialog"
      aria-label="Reference preview"
      style={{ ...position, "--ui-text-scale": uiTextSize / 100 }}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onFocus={onEnter}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onLeave();
      }}
    >
      <header>
        <strong>Reference preview</strong>
        <button
          className="icon-button"
          aria-label="Close reference preview"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div className="reference-preview-content">
        {preview.targets.map((target) => (
          <section key={target.id} data-reference={target.id}>
            <div className="reference-preview-title">
              <h3>{target.label}</h3>
              <button
                onClick={() => onNavigate(target)}
                aria-label={`Go to ${target.label}`}
              >
                <ArrowUpRight size={14} />
                Page {target.page}
              </button>
            </div>
            {target.type !== "citation" && target.parts.map((part, i) => (
              <Thumbnail
                key={`${target.id}-${i}`}
                pdf={pdf}
                part={part}
                label={target.label}
              />
            ))}
            {target.text && (
              <p
                className="reference-copy-text"
                data-reference-text={target.id}
              >
                {target.text}
              </p>
            )}
            {target.type === "citation" && target.text && (
              <div className="reference-copy-actions">
                <button
                  className="button secondary"
                  onClick={() => copy(target)}
                >
                  <Copy size={13} />
                  {copied === target.id ? "Copied" : "Copy reference"}
                </button>
                <span role="status">
                  {copied === "manual"
                    ? "Text selected. Press ⌘C / Ctrl+C."
                    : "Select any text to copy part of this reference."}
                </span>
              </div>
            )}
          </section>
        ))}
      </div>
    </aside>,
    document.body,
  );
}
