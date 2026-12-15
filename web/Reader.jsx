import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { clampRect, overlap } from "../shared/geometry.js";
import { answerReferenceRect } from "./answer-reference.js";
import ReferencePreview, { textReferenceLinks } from "./ReferencePreview.jsx";
import SelectionColors, { colorValues } from "./ColorPicker.jsx";
import AnnotationHighlights from "./AnnotationHighlights.jsx";
import { annotationParts } from "../shared/annotations.js";
import { readableText, selectionText } from "../shared/selection-text.js";
import { pdfSelectionPages } from "./pdf-selection.js";
import {
  fitPageScale,
  readingPosition,
  readingScroll,
} from "../shared/reading-position.js";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export default function Reader({
  paper,
  index,
  annotations,
  selected,
  draft,
  onSaveDraft,
  onColorChange,
  busy,
  onSelect,
  onDeselect,
  onDraft,
  mode,
  zoom,
  resizingAnnotations,
  jump,
  searchHits,
  activeHit,
  onPage,
  onPosition,
  onNavigate,
  onScale,
  uiTextSize,
  onError,
}) {
  const scroll = useRef(null);
  const pagesElement = useRef(null);
  const [capturedRange, setCapturedRange] = useState(null);
  useEffect(() => {
    if (!capturedRange) return;
    const changed = () => {
      const selection = window.getSelection();
      const range = selection?.rangeCount && selection.getRangeAt(0);
      if (!range || selection.isCollapsed ||
          range.startContainer !== capturedRange.start || range.startOffset !== capturedRange.from ||
          range.endContainer !== capturedRange.end || range.endOffset !== capturedRange.to) {
        setCapturedRange(null);
      }
    };
    changed();
    document.addEventListener("selectionchange", changed);
    return () => document.removeEventListener("selectionchange", changed);
  }, [capturedRange]);
  const location = useRef({ page: 1, y: 0, x: 0.5 });
  const applied = useRef({ jump: null, layout: null });
  const [flash, setFlash] = useState(null);
  const callbacks = useRef({ onPage, onPosition, onScale });
  callbacks.current = { onPage, onPosition, onScale };
  const [pdf, setPdf] = useState(null);
  const marks = annotations.flatMap((annotation) =>
    annotationParts(annotation).map((part) => ({
      ...part,
      id: annotation.id,
      partId: part.id,
      color: annotation.color,
      note: annotation.note,
      resolved: annotation.resolved,
    })),
  );
  const [size, setSize] = useState({
    width: 700,
    availableWidth: 620,
    height: 0,
  });
  const scaleFor = (info) =>
    zoom === "fit" ? fitPageScale(info.width, size.availableWidth) : zoom;
  const [preview, setPreview] = useState(null);
  const previewTimer = useRef(null);
  const hideTimer = useRef(null);
  const previewKey = useRef(null);
  const previewBounds = useRef(null);
  const holdPreview = useCallback(() => {
    clearTimeout(hideTimer.current);
    hideTimer.current = null;
  }, []);
  const closePreview = useCallback(() => {
    clearTimeout(previewTimer.current);
    clearTimeout(hideTimer.current);
    hideTimer.current = null;
    previewKey.current = null;
    previewBounds.current = null;
    setPreview(null);
  }, []);
  const leavePreview = useCallback((event) => {
    const bounds = previewBounds.current;
    if (
      event?.type?.startsWith("pointer") && bounds &&
      event.clientX >= bounds.left - 4 && event.clientX <= bounds.right + 4 &&
      event.clientY >= bounds.top - 4 && event.clientY <= bounds.bottom + 4
    ) {
      holdPreview();
      return;
    }
    if (hideTimer.current) return;
    clearTimeout(previewTimer.current);
    previewKey.current = null;
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      const selection = window.getSelection();
      if (document.activeElement?.matches(".reference-trigger")) return;
      if (
        !selection?.isCollapsed &&
        selection?.anchorNode?.parentElement?.closest(".reference-preview")
      )
        return;
      closePreview();
    }, 240);
  }, [closePreview, holdPreview]);
  function showPreview(link, bounds, immediate = false) {
    if (!link.targetIds.length) {
      closePreview();
      return;
    }
    holdPreview();
    previewBounds.current = bounds;
    const key = `${link.page}:${link.targetIds.join(",")}`;
    if (previewKey.current === key) return;
    clearTimeout(previewTimer.current);
    previewKey.current = key;
    const targets = link.targetIds
      .map((id) => index.references?.targets.find((t) => t.id === id))
      .filter(Boolean);
    const show = () => {
      if (targets.length) setPreview({ targets, bounds });
    };
    if (immediate) show();
    else previewTimer.current = setTimeout(show, 300);
  }
  useEffect(() => {
    closePreview();
    return closePreview;
  }, [paper.document.id, mode, zoom, closePreview]);
  function navigateReference(target) {
    onNavigate(
      target.page,
      target.rect?.y ?? target.y ?? 0,
      target.rect?.x ?? target.x ?? 0.5,
    );
    closePreview();
  }
  function navigateLink(link) {
    const target = index.references?.targets.find(
      (t) => t.id === link.targetIds[0],
    );
    if (target) navigateReference(target);
    else if (link.destination) navigateReference(link.destination);
  }
  function capturePosition() {
    const viewport = scroll.current;
    if (!viewport || resizingAnnotations) return;
    // The browser can clamp scrolling before ResizeObserver updates the PDF layout.
    if (viewport.clientWidth !== size.width || viewport.clientHeight !== size.height) return;
    const { scrollTop, scrollLeft } = viewport;
    if (applied.current.top === scrollTop && applied.current.left === scrollLeft) return;
    applied.current.top = scrollTop;
    applied.current.left = scrollLeft;
    const pages = [...viewport.querySelectorAll(".pdf-page")].map(
      (el) => ({
        number: Number(el.dataset.page),
        ...el.getBoundingClientRect().toJSON(),
      }),
    );
    const position = readingPosition(pages, viewport.getBoundingClientRect());
    if (position) {
      if (position.page !== location.current.page)
        callbacks.current.onPage(position.page);
      location.current = position;
      callbacks.current.onScale?.(scaleFor(index.pages[position.page - 1]));
      callbacks.current.onPosition?.(position);
    }
  }
  useEffect(() => {
    let cancelled = false;
    const loading = pdfjs.getDocument({
      url: `/api/papers/${paper.document.id}/pdf`,
      isEvalSupported: false,
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
      wasmUrl: "/pdfjs/wasm/",
      iccUrl: "/pdfjs/iccs/",
    });
    loading.promise
      .then((doc) => {
        if (!cancelled) setPdf(doc);
      })
      .catch((e) => {
        if (!cancelled) onError(e.message);
      });
    return () => {
      cancelled = true;
      setPdf(null);
      loading.destroy();
    };
  }, [paper.document.id]);
  useLayoutEffect(() => {
    const measure = () => {
      const element = scroll.current;
      const style = getComputedStyle(pagesElement.current);
      const next = {
        width: element.clientWidth,
        height: element.clientHeight,
        availableWidth:
          element.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight),
      };
      setSize((previous) =>
        previous.width === next.width &&
        previous.height === next.height &&
        previous.availableWidth === next.availableWidth
          ? previous
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroll.current);
    observer.observe(pagesElement.current);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!scroll.current) return;
    const layout = `${zoom}:${size.width}:${size.availableWidth}:${size.height}:${uiTextSize}:${resizingAnnotations}`;
    const newJump = jump && jump.stamp !== applied.current.jump;
    if (!newJump && applied.current.layout === layout) return;
    const rect = newJump && jump.flashLabel != null
      ? answerReferenceRect(jump, index, paper.outline)
      : null;
    if (newJump) {
      setFlash(jump.flashLabel == null ? null : { page: jump.page, stamp: jump.stamp, rect });
    }
    const position = {
      ...(newJump
        ? {
            page: jump.page,
            y: rect?.y ?? jump.y ?? 0,
            x: rect ? rect.x + rect.width / 2 : jump.x ?? 0.5,
          }
        : location.current),
      ...(zoom === "fit" ? { x: 0.5 } : {}),
    };
    callbacks.current.onScale?.(scaleFor(index.pages[position.page - 1]));
    const page = scroll.current.querySelector(`[data-page="${position.page}"]`);
    applied.current = { jump: jump?.stamp, layout };
    if (!page) return;
    location.current = position;
    callbacks.current.onPage(position.page);
    const offsets = readingScroll(
      position,
      page.getBoundingClientRect(),
      scroll.current.getBoundingClientRect(),
      {
        top: scroll.current.scrollTop,
        left: scroll.current.scrollLeft,
      },
    );
    scroll.current.scrollTo({ ...offsets, behavior: "instant" });
    applied.current.top = scroll.current.scrollTop;
    applied.current.left = scroll.current.scrollLeft;
    callbacks.current.onPosition?.(position);
  }, [jump, zoom, size, uiTextSize, resizingAnnotations, index.pages.length]);
  function selectedPdfText() {
    return pdfSelectionPages(pagesElement.current).map(({ layer, quote }) => {
      const page = Number(layer.closest("[data-page]").dataset.page);
      return readableText(quote, index.pages[page - 1].text);
    }).filter(Boolean).join("\n\n");
  }
  function selectText(event) {
    if (event.button !== 0 || mode === "region" || event.target.closest("button")) return;
    setTimeout(() => {
      const selection = window.getSelection();
      const parts = [];
      for (const { layer, range: local, quote } of pdfSelectionPages(pagesElement.current, selection)) {
        if (!quote) continue;
        const page = layer.closest("[data-page]");
        const bounds = page.getBoundingClientRect();
        const rects = [...local.getClientRects()]
          .filter(
            (rect) =>
              rect.width > 1 &&
              rect.height > 2 &&
              rect.height < 80 &&
              rect.left >= bounds.left - 2 &&
              rect.right <= bounds.right + 2,
          )
          .map((rect) =>
            clampRect({
              x: (rect.left - bounds.left) / bounds.width,
              y: (rect.top - bounds.top) / bounds.height,
              width: rect.width / bounds.width,
              height: rect.height / bounds.height,
            }),
          );
        const deduped = rects.filter(
          (rect, index) =>
            rect.width > 0 &&
            rect.height > 0 &&
            !rects
              .slice(0, index)
              .some(
                (previous) =>
                  Math.abs(previous.x - rect.x) < 0.001 &&
                  Math.abs(previous.y - rect.y) < 0.001 &&
                  Math.abs(previous.width - rect.width) < 0.002,
              ),
        );
        if (deduped.length)
          parts.push({
            kind: "text",
            context: { pageText: index.pages[Number(page.dataset.page) - 1].text },
            anchor: {
              page: Number(page.dataset.page),
              rects: deduped,
              quote: { exact: quote },
            },
          });
      }
      if (parts.length && onDraft({ parts }) !== false) {
        const range = selection.getRangeAt(0);
        setCapturedRange({ start: range.startContainer, from: range.startOffset, end: range.endContainer, to: range.endOffset });
      }
    }, 10);
  }

  return (
    <div
      className={`reader-scroll mode-${mode}`}
      ref={scroll}
      aria-label="PDF pages"
      onClick={(event) => {
        if (
          window.getSelection()?.isCollapsed &&
          !event.target.closest(".pdf-page, button, a, input, textarea, select")
        )
          onDeselect();
      }}
      onScroll={() => {
        closePreview();
        capturePosition();
      }}
    >
      <div className={`reader-pages${capturedRange && (draft || selected) ? " captured-selection" : ""}`} ref={pagesElement}
        onCopy={(event) => {
          const text = selectedPdfText();
          if (text && event.clipboardData) {
            event.clipboardData.setData("text/plain", text);
            event.preventDefault();
          }
        }}
      >
        {index.pages.map((info) => (
          <Page
            key={`${paper.document.id}-${info.number}`}
            pdf={pdf}
            info={info}
            flash={flash?.page === info.number ? flash : null}
            scale={scaleFor(info)}
            resizing={resizingAnnotations && zoom === "fit"}
            mode={mode}
            annotations={marks.filter((a) => a.anchor.page === info.number)}
            selected={selected}
            draftParts={(draft ? annotationParts(draft) : [])
              .filter((part) => part.anchor.page === info.number)
              .map((part) => ({ ...part, color: draft.color }))}
            onColorChange={onColorChange}
            onSaveDraft={onSaveDraft}
            onCopyText={async (part) => {
              try { await navigator.clipboard.writeText(selectedPdfText() || selectionText(part)); }
              catch { onError("Clipboard access failed. Select the passage and use the browser’s Copy command."); }
            }}
            busy={busy}
            onSelect={onSelect}
            onDeselect={onDeselect}
            onSelectText={selectText}
            onDraft={onDraft}
            onError={onError}
            hits={searchHits.filter((h) => h.page === info.number)}
            activeHit={activeHit}
            references={index.references}
            onPreview={showPreview}
            onLeavePreview={leavePreview}
            onNavigateLink={navigateLink}
          />
        ))}
      </div>
      {preview && pdf && (
        <ReferencePreview
          preview={preview}
          pdf={pdf}
          onEnter={holdPreview}
          onLeave={leavePreview}
          onClose={closePreview}
          onNavigate={navigateReference}
          uiTextSize={uiTextSize}
        />
      )}
      <div className="reader-bottom">
        Select a passage to annotate · Drag a region for figures and equations ·
        Esc to deselect
      </div>
    </div>
  );
}

function ReferenceFlash({ ready, style }) {
  const [phase, setPhase] = useState("waiting");
  useEffect(() => {
    if (ready && phase === "waiting") setPhase("visible");
  }, [ready, phase]);
  if (phase !== "visible") return null;
  return (
    <div
      aria-hidden="true"
      className={style ? "reference-flash" : "reference-flash page-flash"}
      style={style}
      onAnimationEnd={() => setPhase("done")}
    />
  );
}

function Page({
  pdf,
  info,
  flash,
  scale,
  resizing,
  mode,
  annotations,
  selected,
  draftParts,
  onSaveDraft,
  onCopyText,
  onColorChange,
  busy,
  onSelect,
  onDeselect,
  onSelectText,
  onDraft,
  onError,
  hits,
  activeHit,
  references,
  onPreview,
  onLeavePreview,
  onNavigateLink,
}) {
  const container = useRef(null);
  const canvas = useRef(null);
  const text = useRef(null);
  const [visible, setVisible] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [region, setRegion] = useState(null);
  const [referenceLinks, setReferenceLinks] = useState([]);
  const origin = useRef(null);
  useEffect(() => {
    if (mode !== "region") {
      origin.current = null;
      setRegion(null);
    }
  }, [mode]);
  const highlighted =
    draftParts.at(-1) ||
    annotations.find((annotation) => annotation.id === selected);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { rootMargin: "900px 0px" },
    );
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  // Stretch the current canvas during the drag and rasterize at the final width.
  const renderScale = resizing ? null : scale;
  useEffect(() => {
    if (!visible || !pdf || !renderScale) return;
    let cancelled = false;
    let rendering;
    let layer;
    setRendered(false);
    const work = async () => {
      const page = await pdf.getPage(info.number);
      if (cancelled) return;
      const viewport = page.getViewport({ scale: renderScale });
      const outputScale = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.sqrt(16_777_216 / (viewport.width * viewport.height)),
      );
      const element = canvas.current;
      element.width = Math.ceil(viewport.width * outputScale);
      element.height = Math.ceil(viewport.height * outputScale);
      rendering = page.render({
        canvas: element,
        viewport,
        transform: [outputScale, 0, 0, outputScale, 0, 0],
      });
      const content = text.current;
      content.replaceChildren();
      layer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container: content,
        viewport,
      });
      await Promise.all([rendering.promise, layer.render()]);
      if (!cancelled) {
        const native = (references?.links || []).filter(
          (l) => l.page === info.number && l.source === "pdf",
        );
        const inferred = textReferenceLinks(
          content,
          references?.targets || [],
          info.number,
        );
        const precise = native.map((link) => {
          const match = inferred.find(
            (l) =>
              l.targetIds.length === 1 &&
              (!link.targetIds.length ||
                !l.targetIds[0].startsWith("citation:")) &&
              l.rects.some((rect) =>
                link.rects.some(
                  (r) => overlap(rect, r) > r.width * r.height * 0.5,
                ),
              ),
          );
          return match ? { ...link, targetIds: match.targetIds } : link;
        });
        setReferenceLinks([...precise, ...inferred]);
        setRendered(true);
      }
    };
    work().catch((e) => {
      if (
        !cancelled &&
        e.name !== "RenderingCancelledException" &&
        e.name !== "AbortException"
      )
        onError(`Page ${info.number}: ${e.message}`);
    });
    return () => {
      cancelled = true;
      rendering?.cancel();
      layer?.cancel();
    };
  }, [visible, pdf, renderScale, info.number, references]);
  const position = (r) => ({
    left: `${r.x * 100}%`,
    top: `${r.y * 100}%`,
    width: `${r.width * 100}%`,
    height: `${r.height * 100}%`,
  });
  const point = (event) => {
    const bounds = container.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
    };
  };
  function regionStart(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    origin.current = point(event);
    setRegion(null);
  }
  function regionMove(event) {
    if (!origin.current) return;
    const p = point(event);
    setRegion({
      x: Math.min(p.x, origin.current.x),
      y: Math.min(p.y, origin.current.y),
      width: Math.abs(p.x - origin.current.x),
      height: Math.abs(p.y - origin.current.y),
    });
  }
  function regionEnd(event) {
    if (!origin.current) return;
    const p = point(event);
    const r = {
      x: Math.min(p.x, origin.current.x),
      y: Math.min(p.y, origin.current.y),
      width: Math.abs(p.x - origin.current.x),
      height: Math.abs(p.y - origin.current.y),
    };
    origin.current = null;
    setRegion(null);
    if (r.width * info.width < 5 || r.height * info.height < 5) {
      if (draftParts.length || selected) onDeselect();
      return;
    }
    let preview;
    if (rendered) {
      const crop = document.createElement("canvas");
      const source = canvas.current;
      crop.width = Math.ceil(r.width * source.width);
      crop.height = Math.ceil(r.height * source.height);
      crop
        .getContext("2d")
        .drawImage(
          source,
          r.x * source.width,
          r.y * source.height,
          r.width * source.width,
          r.height * source.height,
          0,
          0,
          crop.width,
          crop.height,
        );
      preview = crop.toDataURL("image/png");
    }
    onDraft({
      kind: "region",
      anchor: { page: info.number, rects: [r], quote: { exact: "" } },
      preview,
    });
  }
  function clickAnnotation(event) {
    if (
      mode === "region" ||
      event.target.closest("button, input, textarea, select, a") ||
      !window.getSelection()?.isCollapsed
    ) return;
    const p = point(event);
    const link = referenceLinks.find((l) =>
      l.rects.some(
        (r) =>
          p.x >= r.x &&
          p.x <= r.x + r.width &&
          p.y >= r.y &&
          p.y <= r.y + r.height,
      ),
    );
    if (link) {
      onNavigateLink(link);
      return;
    }
    const annotation = annotations.find((a) =>
      a.anchor.rects.some(
        (r) =>
          p.x >= r.x &&
          p.x <= r.x + r.width &&
          p.y >= r.y &&
          p.y <= r.y + r.height,
      ),
    );
    const draftHit = draftParts.some((part) => part.anchor.rects.some((rect) =>
      p.x >= rect.x && p.x <= rect.x + rect.width &&
      p.y >= rect.y && p.y <= rect.y + rect.height,
    ));
    if (draftHit) return;
    if (annotation) onSelect(annotation.id);
    else onDeselect();
  }
  function hoverReference(event) {
    if (
      mode === "region" ||
      event.buttons ||
      !window.getSelection()?.isCollapsed
    )
      return;
    const p = point(event);
    const link = referenceLinks.find((l) =>
      l.rects.some(
        (r) =>
          p.x >= r.x &&
          p.x <= r.x + r.width &&
          p.y >= r.y &&
          p.y <= r.y + r.height,
      ),
    );
    if (!link) {
      container.current.style.cursor = "";
      onLeavePreview(event);
      return;
    }
    container.current.style.cursor = "pointer";
    if (!link.targetIds.length) {
      onLeavePreview();
      return;
    }
    const rect = link.rects[0],
      bounds = container.current.getBoundingClientRect();
    onPreview(link, {
      left: bounds.left + rect.x * bounds.width,
      right: bounds.left + (rect.x + rect.width) * bounds.width,
      top: bounds.top + rect.y * bounds.height,
      bottom: bounds.top + (rect.y + rect.height) * bounds.height,
    });
  }
  return (
    <div className="page-wrap" style={{ width: info.width * scale }}>
      <div
        className="pdf-page"
        data-page={info.number}
        ref={container}
        style={{ width: info.width * scale, height: info.height * scale }}
        onMouseUp={(event) => onSelectText(event, info.number)}
        onClick={clickAnnotation}
        onPointerMove={hoverReference}
        onPointerLeave={onLeavePreview}
      >
        <canvas ref={canvas} className={rendered ? "" : "unrendered"} />
        {!rendered && <div className="page-loading">Page {info.number}</div>}
        <div className="annotation-highlights">
          {flash && (
            <ReferenceFlash
              key={flash.stamp}
              ready={visible && rendered}
              style={flash.rect && position(flash.rect)}
            />
          )}
          <AnnotationHighlights
            annotations={annotations}
            draftParts={draftParts}
            selected={selected}
          />
          {hits.flatMap((h) =>
            h.rects.map((r, i) => (
              <div
                className={`search-highlight ${h.id === activeHit ? "active" : ""}`}
                key={`${h.id}-${i}`}
                style={position(r)}
              />
            )),
          )}
          {annotations
            .filter((a) => a.anchor.ink)
            .map((a) => (
              <svg
                key={`ink-${a.id}-${a.partId}`}
                className="imported-ink"
                viewBox={`0 0 ${info.width} ${info.height}`}
              >
                {a.anchor.ink.paths.map((points, i) => (
                  <polyline
                    key={i}
                    points={points
                      .map(([x, y]) => `${x * info.width},${y * info.height}`)
                      .join(" ")}
                    fill="none"
                    stroke={a.anchor.ink.color}
                    strokeWidth={a.anchor.ink.width * info.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
              </svg>
            ))}
        </div>
        <div
          className="textLayer"
          ref={text}
          style={{
            "--total-scale-factor": scale,
            "--scale-round-x": "1px",
            "--scale-round-y": "1px",
          }}
        />
        {mode !== "region" &&
          rendered &&
          referenceLinks.map((link, i) => (
            <button
              key={i}
              className="reference-trigger"
              style={position(link.rects[0])}
              aria-label={
                link.targetIds.length
                  ? `Preview ${link.targetIds.map((id) => references.targets.find((t) => t.id === id)?.label).join(", ")}`
                  : `Go to page ${link.destination.page}`
              }
              aria-haspopup={link.targetIds.length ? "dialog" : undefined}
              onFocus={(e) =>
                onPreview(link, e.currentTarget.getBoundingClientRect(), true)
              }
              onBlur={onLeavePreview}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  document.querySelector(".reference-preview button")?.focus();
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                onNavigateLink(link);
              }}
            />
          ))}
        {mode === "region" && (
          <div
            className="region-layer"
            onPointerDown={regionStart}
            onPointerMove={regionMove}
            onPointerUp={regionEnd}
            onPointerCancel={() => {
              origin.current = null;
              setRegion(null);
            }}
          >
            {region && (
              <div className="region-draft" style={position(region)} />
            )}
          </div>
        )}
        {annotations.map((a, i) => (
          <button
            key={`${a.id}-${a.partId}`}
            className={`margin-mark ${selected === a.id ? "active" : ""}`}
            style={{
              top: `${a.anchor.rects[0].y * 100}%`,
              "--mark-color": colorValues[a.color] || a.color,
            }}
            title={a.note || selectionText(a) || "Region annotation"}
            aria-label={`Open annotation ${i + 1} on page ${info.number}`}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(a.id);
            }}
          >
            {i + 1}
          </button>
        ))}
        {highlighted && (
          <SelectionColors
            container={container}
            anchor={highlighted.anchor}
            scale={scale}
            color={highlighted.color}
            onChange={onColorChange}
            onSave={draftParts.length ? onSaveDraft : undefined}
            onCopy={highlighted.kind === "text" ? () => onCopyText(highlighted) : undefined}
            disabled={busy}
          />
        )}
      </div>
      <div className="page-caption">
        <span>Page {info.number}</span>
        {!info.text.trim() && <span>No text layer · use Region</span>}
      </div>
    </div>
  );
}

export function searchPaper(index, query) {
  if (!query.trim() || !index) return [];
  const result = [];
  const needle = query
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  for (const page of index.pages) {
    let full = "";
    const mapped = [];
    for (const item of page.items) {
      if (full) full += " ";
      const start = full.length;
      full += item.text.normalize("NFKC").toLowerCase();
      mapped.push({ start, end: full.length, rect: item.rect });
    }
    let offset = 0;
    while (
      (offset = full.indexOf(needle, offset)) !== -1 &&
      result.length < 1500
    ) {
      const end = offset + needle.length;
      const rects = mapped
        .filter((i) => i.end > offset && i.start < end)
        .map((i) => clampRect(i.rect))
        .filter((r) => r.width > 0 && r.height > 0);
      result.push({
        id: `${page.number}-${offset}`,
        page: page.number,
        rects,
        snippet: full.slice(
          Math.max(0, offset - 50),
          Math.min(full.length, end + 90),
        ),
      });
      offset = end;
    }
  }
  return result;
}
