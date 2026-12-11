import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Copy, CornerDownRight, MessageSquare, Plus, X } from "lucide-react";
import { MAX_RESPONSE_COMMENT, MAX_RESPONSE_QUOTE, sameResponseSelection, isSelectableResponse } from "../shared/response-selections.js";
import { hashResponse, rangeForResponse, selectionInResponse } from "./response-selection.js";
import MarkdownEditor from "./MarkdownEditor.jsx";
import MarkdownContent from "./MarkdownContent.jsx";

export function ResponseQuotes({ selections, onRemove, onComment, onView, onReply, canSend = true }) {
  return <div className="response-quotes" aria-label="Quoted agent responses">
    {selections.map((selection, index) => <div className="response-quote" key={selection.id}>
      <div className="response-quote-heading">
        <button type="button" className="text-button" onClick={() => onView?.(selection)} title="Show the original response" aria-label={`Show original response for selection ${index + 1}`}><CornerDownRight size={13} />Selection {index + 1}</button>
        {onRemove && <button type="button" className="icon-button" aria-label={`Remove response selection ${index + 1}`} onClick={() => onRemove(selection.id)}><X size={13} /></button>}
      </div>
      <blockquote>{selection.text}</blockquote>
      {onComment ? <>
        <textarea aria-label={`Comment on response selection ${index + 1}`} placeholder="Comment on this selection (optional)" value={selection.comment || ""} maxLength={MAX_RESPONSE_COMMENT} rows={2} onChange={(event) => onComment(selection.id, event.target.value)} />
        {onReply && <button type="button" className="text-button reply-to-quote" disabled={!canSend || !selection.comment?.trim()} onClick={() => onReply(selection)}><MessageSquare size={13} />Reply to this selection</button>}
      </> : selection.comment && <MarkdownContent className="response-quote-comment">{selection.comment}</MarkdownContent>}
    </div>)}
  </div>;
}

export default function ResponseSelectionTools({ annotation, historyId, containerRef, attached, draftReply, setDraftReply, onAdd, onSend, canSend, focus, onClearFocus, visible = true }) {
  const [popup, setPopup] = useState(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const popupRef = useRef(null);
  const inputRef = useRef(null);
  const nativeRange = useRef(null);
  const latest = useRef({});
  latest.current = { popup, draftReply, annotation, historyId, visible, focus };
  const findBody = (messageId) => containerRef.current?.querySelector(`[data-response-message="${CSS.escape(messageId)}"]`);

  useEffect(() => {
    let timer;
    function selected() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const state = latest.current;
        if (!state.visible || state.popup?.mode === "reply") return;
        const selection = window.getSelection();
        if (!selection?.rangeCount || selection.isCollapsed) { setPopup(null); return; }
        const range = selection.getRangeAt(0);
        const element = (node) => node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        const body = element(range.startContainer)?.closest("[data-response-message]");
        if (!body || !containerRef.current?.contains(body) || !body.contains(range.endContainer)) { setPopup(null); return; }
        const message = state.annotation.threads.find((thread) => thread.id === state.historyId)?.messages.find((message) => message.id === body.dataset.responseMessage);
        if (!isSelectableResponse(message)) return;
        const quote = selectionInResponse(body, range);
        if (!quote) return;
        const rects = [...range.getClientRects()].filter((rect) => rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight);
        const rect = rects.at(-1) || range.getBoundingClientRect();
        nativeRange.current = range.cloneRange();
        setError(quote.text.length > MAX_RESPONSE_QUOTE ? `Select up to ${MAX_RESPONSE_QUOTE.toLocaleString()} characters at a time.` : "");
        setPopup({ mode: "menu", rect: { left: rect.left, top: rect.top, bottom: rect.bottom }, selection: { ...quote, threadId: state.historyId, messageId: message.id }, sourceText: message.text });
      }, 80);
    }
    function outside(event) {
      if (event.button !== 0 || event.ctrlKey || popupRef.current?.contains(event.target)) return;
      if (latest.current.popup) { setPopup(null); window.getSelection()?.removeAllRanges(); }
    }
    function escape(event) {
      if (event.key !== "Escape" || event.isComposing || !latest.current.visible) return;
      const selection = window.getSelection();
      const hasSelection = selection && !selection.isCollapsed && containerRef.current?.contains(selection.anchorNode);
      if (!latest.current.popup && !hasSelection && !latest.current.focus) return;
      event.preventDefault();
      event.stopPropagation();
      setPopup(null);
      nativeRange.current = null;
      onClearFocus?.();
      window.getSelection()?.removeAllRanges();
    }
    function scroll() {
      if (latest.current.popup?.mode !== "menu" || !nativeRange.current) return;
      const panel = containerRef.current?.closest(".annotation-scroll")?.getBoundingClientRect();
      const rects = [...nativeRange.current.getClientRects()].filter((rect) => rect.width && rect.height && rect.bottom > (panel?.top || 0) && rect.top < (panel?.bottom || innerHeight));
      const rect = rects.at(-1);
      if (!rect) setPopup(null);
      else setPopup((current) => current?.mode === "menu" ? { ...current, rect: { left: rect.left, top: rect.top, bottom: rect.bottom } } : current);
    }
    document.addEventListener("selectionchange", selected);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", scroll);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", selected);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", scroll);
    };
  }, [containerRef, onClearFocus]);

  useEffect(() => { setPopup(null); nativeRange.current = null; }, [historyId, visible]);
  useLayoutEffect(() => {
    if (!popup || !popupRef.current) return;
    const positionPopup = () => {
      const bounds = popupRef.current.getBoundingClientRect();
      const anchor = popup.rect;
      setPosition({ left: Math.max(8, Math.min(anchor.left, innerWidth - bounds.width - 8)), top: Math.max(8, Math.min(anchor.top > bounds.height + 16 ? anchor.top - bounds.height - 8 : anchor.bottom + 8, innerHeight - bounds.height - 8)) });
    };
    positionPopup();
    const observer = new ResizeObserver(positionPopup);
    observer.observe(popupRef.current);
    window.addEventListener("resize", positionPopup);
    if (popup.mode === "reply") inputRef.current?.focus();
    return () => { observer.disconnect(); window.removeEventListener("resize", positionPopup); };
  }, [popup?.mode, popup?.rect, error]);

  useEffect(() => {
    if (!visible || !CSS.highlights || typeof Highlight === "undefined") return;
    const ranges = [...attached, ...(draftReply ? [draftReply.selection] : []), ...(focus ? [focus] : []), ...(popup ? [popup.selection] : [])].flatMap((selection) => {
      const body = findBody(selection.messageId);
      const range = body && rangeForResponse(body, selection);
      return range ? [range] : [];
    });
    CSS.highlights.set("paperbraid-response-selection", new Highlight(...ranges));
    return () => CSS.highlights.delete("paperbraid-response-selection");
  }, [attached, draftReply, focus, popup, annotation, historyId, visible]);

  async function capture() {
    return { ...popup.selection, id: crypto.randomUUID(), sourceHash: await hashResponse(popup.sourceText), comment: "" };
  }
  async function replyToSelection() {
    try {
      const selection = await capture();
      if (draftReply?.text.trim() && !sameResponseSelection(draftReply.selection, selection)) {
        if (!onAdd({ ...draftReply.selection, comment: draftReply.text })) return;
      }
      const text = draftReply && sameResponseSelection(draftReply.selection, selection) ? draftReply.text : "";
      setDraftReply({ selection, text });
      setPopup((value) => value ? { ...value, mode: "reply", selection } : null);
      window.getSelection()?.removeAllRanges();
    } catch (error) { setError(error.message); }
  }
  async function addToQuestion() {
    try {
      const selection = popup.mode === "reply" ? { ...draftReply.selection, comment: draftReply.text } : await capture();
      if (!onAdd(selection)) return;
      if (popup.mode === "reply") setDraftReply(null);
      setPopup(null);
      window.getSelection()?.removeAllRanges();
    } catch (error) { setError(error.message); }
  }
  async function send() {
    if (!draftReply?.text.trim() || !canSend || sending) return;
    const submitted = draftReply;
    setSending(true);
    try {
      if (await onSend(submitted.text, [{ ...submitted.selection, comment: "" }])) {
        setDraftReply((current) => current?.selection.id === submitted.selection.id && current.text === submitted.text ? null : current);
        setPopup(null);
      }
    } finally { setSending(false); }
  }
  function resume() {
    const body = findBody(draftReply.selection.messageId);
    const rect = body?.getBoundingClientRect() || containerRef.current.getBoundingClientRect();
    setError("");
    setPopup({ mode: "reply", selection: draftReply.selection, rect: { left: rect.left, top: Math.max(90, rect.top), bottom: Math.min(innerHeight - 100, rect.bottom) } });
  }
  return <>
    {draftReply && popup?.mode !== "reply" && <div className="response-reply-draft">
      <button type="button" className="text-button" onClick={resume}>Resume reply to selection</button>
      <button type="button" className="icon-button" aria-label="Discard selection reply draft" onClick={() => setDraftReply(null)}><X size={14} /></button>
    </div>}
    {popup && visible && createPortal(<div ref={popupRef} className={`response-selection-popover ${popup.mode}`} style={position} role="dialog" aria-label={popup.mode === "reply" ? "Reply to selected response" : "Response selection actions"} onPointerDown={(event) => event.stopPropagation()}>
      {popup.mode === "menu" ? <div className="response-selection-actions" onMouseDown={(event) => event.preventDefault()}>
        <button type="button" aria-label="Copy selected text" title="Copy selected text" onClick={async () => {
          try { await navigator.clipboard.writeText(popup.selection.text); }
          catch { setError("Use the browser’s Copy command to copy the selected passage."); }
        }}><Copy size={14} /></button>
        <button type="button" disabled={popup.selection.text.length > MAX_RESPONSE_QUOTE} onClick={replyToSelection}><MessageSquare size={14} />Reply to selection</button>
        <button type="button" disabled={popup.selection.text.length > MAX_RESPONSE_QUOTE} onClick={addToQuestion}><Plus size={14} />Add to question</button>
      </div> : draftReply && <>
        <div className="response-quote-heading"><strong>Reply to selection</strong><button type="button" className="icon-button" aria-label="Close selection reply" onClick={() => setPopup(null)}><X size={15} /></button></div>
        <blockquote>{draftReply.selection.text}</blockquote>
        <MarkdownEditor inputRef={inputRef} aria-label="Reply to selected text" value={draftReply.text} maxLength={MAX_RESPONSE_COMMENT} disabled={sending} onChange={(event) => setDraftReply((value) => ({ ...value, text: event.target.value }))} onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); send(); }
        }} />
        {!canSend && <p className="small-hint">An answer is pending or the reader is disconnected. You can add this comment to your next question.</p>}
        {historyId !== annotation.activeThreadId && <p className="small-hint">Your reply will be added to the current thread.</p>}
        <div className="response-selection-actions">
          <button type="button" className="button secondary" disabled={sending} onClick={addToQuestion}><Plus size={14} />Add to question</button>
          <button type="button" className="button primary" disabled={!canSend || sending || !draftReply.text.trim()} onClick={send}><ArrowUp size={14} />Send reply</button>
        </div>
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>, containerRef.current?.closest(".app") || document.body)}
  </>;
}
