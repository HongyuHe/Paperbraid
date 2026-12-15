import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import MarkdownContent from "./MarkdownContent.jsx";
import MarkdownEditor from "./MarkdownEditor.jsx";
import ResponseSelectionTools, { ResponseQuotes } from "./ResponseSelections.jsx";
import { hashResponse, rangeForResponse } from "./response-selection.js";
import { MAX_RESPONSE_SELECTIONS, MAX_RESPONSE_COMMENT, sameResponseSelection, isSelectableResponse } from "../shared/response-selections.js";
import { selectionText } from "../shared/selection-text.js";
import { annotationColor } from "../shared/colors.js";
import { annotationActivity, useReplyReads } from "./annotation-activity.js";
import {
  ArrowUp,
  Check,
  MessageSquare,
  Pencil,
  RefreshCw,
  Square,
  Trash2,
  X,
  ScanLine,
  Highlighter,
  LoaderCircle,
  Layers,
  Plus,
} from "lucide-react";
import { colorValues } from "./ColorPicker.jsx";
import SelectionParts from "./SelectionParts.jsx";
import {
  annotationParts,
  threadParts,
  selectionLabel,
} from "../shared/annotations.js";

export function ProviderSelect({ provider, onChange, model, onModel }) {
  return (
    <div className="provider-controls">
      <select
        aria-label="AI agent"
        value={provider}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="manual">Current agent via skill</option>
        <option value="codex">Codex CLI</option>
        <option value="claude">Claude Code CLI</option>
      </select>
      {provider !== "manual" && (
        <input
          aria-label="Agent model"
          placeholder="Default model"
          value={model}
          onChange={(e) => onModel(e.target.value)}
        />
      )}
    </div>
  );
}
export function Draft({ draft, setDraft, onSave, saving, onCancel, onJump }) {
  const parts = annotationParts(draft);
  const hasNewParts = parts.length > (draft.lockedCount || 0);
  const input = useRef(null);
  useEffect(() => {
    if (!draft.annotationId && parts[0].kind === "region") input.current?.focus();
  }, [parts[0].id]);
  return (
    <div className="draft-card">
      <div className="eyebrow">
        <span>
          {parts[0].kind === "region" ? (
            <ScanLine size={14} />
          ) : (
            <Highlighter size={14} />
          )}{" "}
          {draft.annotationId
            ? "Add selections"
            : parts.length > 1
              ? "Combined annotation"
              : "New annotation"}
        </span>
        <button
          className="icon-button"
          aria-label="Discard selection"
          title="Discard selection (Esc)"
          onClick={onCancel}
        >
          <X size={16} />
        </button>
      </div>
      <div className="selection-count">
        {parts.length} {parts.length === 1 ? "selection" : "selections"} ·{" "}
        {selectionLabel(draft)}
      </div>
      <p className="small-hint selection-hint">
        Select more text or draw regions on any page to add them to this
        annotation.
      </p>
      {draft.annotationId && (
        <p className="small-hint">
          Saving starts a new chat. Earlier questions and answers stay in the
          thread history.
        </p>
      )}
      <SelectionParts
        parts={parts}
        color={draft.color}
        onJump={onJump}
        lockedCount={draft.lockedCount || 0}
        onRemove={(index) =>
          setDraft((current) => ({
            ...current,
            parts: annotationParts(current).filter((part, at) => at !== index),
          }))
        }
        onDescription={(index, description) =>
          setDraft((current) => ({
            ...current,
            parts: annotationParts(current).map((part, at) =>
              at === index
                ? { ...part, anchor: { ...part.anchor, description } }
                : part,
            ),
          }))
        }
      />
      <label className="field-label" htmlFor="annotation-note">
        Your note or question
      </label>
      <MarkdownEditor
        id="annotation-note"
        inputRef={input}
        value={draft.note || ""}
        onChange={(e) => setDraft({ ...draft, note: e.target.value })}
        onKeyDown={(e) => {
          if (
            (e.metaKey || e.ctrlKey) &&
            e.key === "Enter" &&
            draft.note?.trim()
          ) {
            e.preventDefault();
            onSave(true);
          }
        }}
      />
      <div className="draft-actions">
        <button
          className="button secondary"
          disabled={saving || !hasNewParts}
          onClick={() => onSave(false)}
        >
          Save note
        </button>
        <button
          className="button primary"
          disabled={saving || !hasNewParts || !draft.note?.trim()}
          onClick={() => onSave(true)}
        >
          {saving ? (
            <LoaderCircle size={15} className="spin" />
          ) : (
            <ArrowUp size={15} />
          )}{" "}
          Ask agent
        </button>
      </div>
      <p className="small-hint">
        Saving a note keeps the agent idle. Ask agent sends the selection and
        surrounding context.
      </p>
    </div>
  );
}

export default function Annotations({
  paper,
  selected,
  setSelected,
  onJump,
  onUpdate,
  onAsk,
  onRequest,
  onDelete,
  onAddSelection,
  onCombine,
  busy,
  trackReads,
  onPaperLink,
}) {
  const [filter, setFilter] = useState("all");
  const [colorFilter, setColorFilter] = useState("all");
  const [combining, setCombining] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [focusTarget, setFocusTarget] = useState(null);
  const { isRead, markRead } = useReplyReads(paper.document.id);
  const activity = useMemo(() => annotationActivity(paper, isRead), [paper, isRead]);
  const activityFilter = filter === "unanswered" || filter === "unread" ? filter : null;
  useEffect(() => {
    setFocusTarget((current) => current?.annotationId === selected ? current : null);
  }, [selected]);
  useEffect(() => {
    setCombining(false);
    setChosen([]);
    setColorFilter("all");
  }, [paper.document.id]);
  const annotation = paper.annotations.find((a) => a.id === selected);
  const availableColors = [...new Map(
    paper.annotations.map((a) => {
      const color = annotationColor(a.color);
      return [color.key, color];
    }),
  ).values()].sort((a, b) => a.label.localeCompare(b.label));
  if (colorFilter !== "all" && !availableColors.some((color) => color.key === colorFilter))
    availableColors.push(annotationColor(colorFilter));
  const visibleAnnotations = paper.annotations.filter((a) => {
    if (colorFilter !== "all" && annotationColor(a.color).key !== colorFilter) return false;
    if (activityFilter) return activity.get(a.id)[activityFilter].length > 0;
    return filter === "all" || (filter === "resolved" ? a.resolved : !a.resolved);
  });

  function filterButton(value, label) {
    return (
      <button
        key={value}
        className={filter === value ? "active" : ""}
        aria-pressed={filter === value}
        onClick={() => {
          setFilter(value);
          setCombining(false);
          setChosen([]);
        }}
      >
        {label}
      </button>
    );
  }

  function selectAnnotation(a) {
    if (combining) {
      setChosen((current) =>
        current.includes(a.id)
          ? current.filter((id) => id !== a.id)
          : [...current, a.id],
      );
      return;
    }
    const target = activityFilter && activity.get(a.id)[activityFilter][0];
    const thread = target && a.threads.find((item) => item.id === target.threadId);
    const anchor = thread ? (threadParts(a, thread)[0]?.anchor || a.anchor) : a.anchor;
    setFocusTarget(target ? { ...target, annotationId: a.id } : null);
    setSelected(a.id);
    onJump(anchor.page, anchor.rects[0].y);
  }

  function activityLabel(id) {
    const item = activity.get(id);
    if (activityFilter) return `${item[activityFilter].length} ${activityFilter}`;
    return `${item.replies} ${item.replies === 1 ? "reply" : "replies"}`;
  }

  let emptyMessage = "No annotations match these filters.";
  if (colorFilter === "all" && filter === "unanswered") emptyMessage = "No unanswered questions.";
  if (colorFilter === "all" && filter === "unread") emptyMessage = "No unread replies.";
  return (
    <>
      {!annotation && (
        <>
          <div className="annotation-filters">
            {filterButton("all", "All")}
            {filterButton("open", "Open")}
            {filterButton("resolved", "Resolved")}
            <select
              aria-label="Filter annotations by color"
              value={colorFilter}
              onChange={(event) => {
                setColorFilter(event.target.value);
                setCombining(false);
                setChosen([]);
              }}
            >
              <option value="all">All colors</option>
              {availableColors.map((color) => (
                <option key={color.key} value={color.key}>{color.label}</option>
              ))}
            </select>
            <div className="annotation-activity-filters" role="group" aria-label="Filter conversations">
              {filterButton("unanswered", "Unanswered")}
              {filterButton("unread", "Unread replies")}
            </div>
          </div>
          {paper.annotations.length > 1 && (
            <div className="annotation-combine-actions">
              {combining ? (
                <>
                  <button
                    className="button secondary small"
                    disabled={busy || chosen.length < 2}
                    onClick={async () => {
                      if (await onCombine(chosen)) {
                        setCombining(false);
                        setChosen([]);
                      }
                    }}
                  >
                    <Layers size={14} /> Combine {chosen.length || "selected"}
                  </button>
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      setCombining(false);
                      setChosen([]);
                    }}
                  >
                    Cancel
                  </button>
                  <p className="small-hint">
                    Notes and earlier chats are kept. Combining starts a new
                    chat.
                  </p>
                </>
              ) : (
                <button
                  className="text-button"
                  onClick={() => {
                    setFilter("all");
                    setCombining(true);
                  }}
                >
                  <Layers size={14} /> Combine annotations
                </button>
              )}
            </div>
          )}
          {paper.annotations.length === 0 && !activityFilter ? (
            <div className="annotations-empty">
              <div className="empty-symbol">
                <MessageSquare size={24} strokeWidth={1.4} />
              </div>
              <h3>Follow your curiosity.</h3>
              <div className="tip">
                <Highlighter size={15} /> Select text to get started
              </div>
              <div className="tip">
                <ScanLine size={15} /> Use Region for visual content
              </div>
            </div>
          ) : (
            <div className="annotation-list">
              {visibleAnnotations.map((a) => (
                  <button
                    className={`annotation-summary ${combining && chosen.includes(a.id) ? "chosen" : ""}`}
                    role={combining ? "checkbox" : undefined}
                    aria-checked={combining ? chosen.includes(a.id) : undefined}
                    aria-label={
                      combining
                        ? `Select annotation on ${selectionLabel(a)}: ${a.note || a.anchor.quote.exact || "Region"}`
                        : undefined
                    }
                    key={a.id}
                    onClick={() => selectAnnotation(a)}
                  >
                    <div className="summary-meta">
                      {combining && (
                        <span className="combine-check" aria-hidden="true">
                          {chosen.includes(a.id) && <Check size={13} />}
                        </span>
                      )}
                      <span>
                        <i
                          style={{
                            background: colorValues[a.color] || a.color,
                          }}
                        />{" "}
                        {selectionLabel(a)}
                      </span>
                      <span>
                        {activityLabel(a.id)} {a.resolved && <Check size={12} />}
                      </span>
                    </div>
                    <p className="summary-quote">
                      {selectionText(a) ||
                        a.anchor.description ||
                        "Figure or equation region"}
                    </p>
                    {annotationParts(a).length > 1 && (
                      <small>{annotationParts(a).length} selections</small>
                    )}
                    <MarkdownContent className="summary-note" compact>{a.note || "Highlight"}</MarkdownContent>
                  </button>
                ))}
              {!visibleAnnotations.length && (
                <div className="annotation-filter-empty">
                  <p>{emptyMessage}</p>
                  <button className="text-button" onClick={() => {
                    setFilter("all");
                    setColorFilter("all");
                  }}>Clear filters</button>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {annotation && (
        <Thread
          key={`${annotation.id}:${annotation.activeThreadId}`}
          paperId={paper.document.id}
          annotation={annotation}
          requests={paper.requests.filter(
            (r) => r.annotationId === annotation.id,
          )}
          onUpdate={onUpdate}
          onAsk={onAsk}
          onRequest={onRequest}
          onDelete={onDelete}
          onAddSelection={onAddSelection}
          onJump={onJump}
          busy={busy}
          focusTarget={focusTarget?.annotationId === annotation.id ? focusTarget : null}
          unreadReplies={activity.get(annotation.id).unread}
          markRead={markRead}
          trackReads={trackReads}
          onPaperLink={onPaperLink}
        />
      )}
    </>
  );
}

function Thread({
  paperId,
  annotation: a,
  requests,
  onUpdate,
  onAsk,
  onRequest,
  onDelete,
  onAddSelection,
  onJump,
  busy,
  focusTarget,
  unreadReplies,
  markRead,
  trackReads,
  onPaperLink,
}) {
  const legacyDraftKey = `paperbraid-thread-draft:${a.id}:${a.activeThreadId}`;
  const draftKey = `paperbraid-thread-draft:${paperId}:${a.id}:${a.activeThreadId}`;
  const savedDraft = useRef(null);
  if (!savedDraft.current) {
    try {
      savedDraft.current = JSON.parse(sessionStorage.getItem(draftKey) ?? sessionStorage.getItem(legacyDraftKey)) || {};
    } catch {
      savedDraft.current = {};
    }
  }
  const [editing, setEditing] = useState(!!savedDraft.current.editing);
  const [note, setNote] = useState(
    savedDraft.current.editing ? savedDraft.current.note : a.note,
  );
  const [reply, setReply] = useState(savedDraft.current.reply || "");
  const [responseSelections, setResponseSelections] = useState(() => Array.isArray(savedDraft.current.responseSelections) ? savedDraft.current.responseSelections : []);
  const selectedResponses = useRef(responseSelections);
  selectedResponses.current = responseSelections;
  const [selectionReply, setSelectionReply] = useState(savedDraft.current.selectionReply || null);
  const [responseError, setResponseError] = useState("");
  const [sourceFocus, setSourceFocus] = useState(null);
  const clearSourceFocus = useCallback(() => setSourceFocus(null), []);
  const replyInput = useRef(null);
  const [historyId, setHistoryId] = useState(
    focusTarget?.threadId || savedDraft.current.historyId || a.activeThreadId,
  );
  const conversation = useRef(null);
  const bottom = useRef(null);
  useEffect(() => {
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ editing, note, reply, historyId, responseSelections, selectionReply }),
      );
      sessionStorage.removeItem(legacyDraftKey);
    } catch {}
  }, [draftKey, editing, note, reply, historyId, responseSelections, selectionReply]);
  useEffect(() => {
    if (!editing) setNote(a.note);
  }, [a.note, editing]);
  const thread = a.threads.find((t) => t.id === historyId) || a.threads.at(-1);
  const unreadIds = useMemo(
    () => new Set(unreadReplies.map((reply) => reply.messageId)),
    [unreadReplies],
  );
  useLayoutEffect(() => {
    if (!focusTarget?.messageId) return;
    const panel = conversation.current?.closest(".annotation-scroll");
    const message = conversation.current?.querySelector(
      `[data-message-id="${CSS.escape(focusTarget.messageId)}"]`,
    );
    if (panel && message) {
      panel.scrollTop += message.getBoundingClientRect().top - panel.getBoundingClientRect().top - 12;
    }
  }, [focusTarget]);
  useEffect(() => {
    if (!trackReads || !unreadIds.size || !conversation.current) return;
    const root = conversation.current.closest(".annotation-scroll");
    const elements = conversation.current.querySelectorAll("[data-unread-reply-id]");
    if (!elements.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (document.hidden) return;
        const ids = entries
          .filter((entry) => entry.intersectionRatio >= 0.5)
          .map(({ target }) => target.dataset.unreadReplyId)
          .filter(Boolean);
        if (ids.length) markRead(ids);
      },
      { root, threshold: 0.5 },
    );
    const observe = () => {
      observer.disconnect();
      if (!document.hidden) elements.forEach((element) => observer.observe(element));
    };
    observe();
    document.addEventListener("visibilitychange", observe);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", observe);
    };
  }, [thread.id, unreadIds, markRead, trackReads]);
  const archived = thread.id !== a.activeThreadId;
  const parts = threadParts(a, thread);
  const displayedNote = archived ? (thread.sourceNote ?? a.note) : a.note;
  const pending = requests.find(
    (r) =>
      r.threadId === a.activeThreadId &&
      ["queued", "running"].includes(r.status),
  );
  const hasMessages = thread.messages.length > 0;
  const canAsk = Boolean(reply.trim() || responseSelections.some((selection) => selection.comment?.trim()));
  function addResponseSelection(selection) {
    const current = selectedResponses.current;
    const existing = current.find((item) => sameResponseSelection(item, selection));
    if (!existing && current.length >= MAX_RESPONSE_SELECTIONS) {
      const message = `A question can include up to ${MAX_RESPONSE_SELECTIONS} response selections.`;
      setResponseError(message);
      throw new Error(message);
    }
    const comment = existing && selection.comment && selection.comment !== existing.comment ? [existing.comment, selection.comment].filter(Boolean).join("\n\n") : existing?.comment;
    if (comment?.length > MAX_RESPONSE_COMMENT) {
      const message = "The combined comment is too long. Shorten the existing comment before adding more.";
      setResponseError(message);
      throw new Error(message);
    }
    if (!existing || comment !== existing.comment) {
      const next = existing ? current.map((item) => item !== existing ? item : { ...item, comment }) : [...current, selection];
      selectedResponses.current = next;
      setResponseSelections(next);
    }
    setResponseError("");
    setHistoryId(a.activeThreadId);
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (focused && focused !== document.body && focused !== replyInput.current && !focused.closest(".response-selection-popover")) return;
      replyInput.current?.scrollIntoView({ block: "center", behavior: "instant" });
      replyInput.current?.focus({ preventScroll: true });
    });
    return true;
  }
  async function viewResponseSelection(selection) {
    const sourceThread = a.threads.find((thread) => thread.id === selection.threadId);
    const source = sourceThread?.messages.find((message) => message.id === selection.messageId);
    if (!source) { setResponseError("The original response was removed. Your saved quotation is still available."); return; }
    if (await hashResponse(source.text) !== selection.sourceHash) { setResponseError("The original response changed. Your saved quotation is still available."); return; }
    setResponseError("");
    setHistoryId(sourceThread.id);
    setSourceFocus({ ...selection, visit: Date.now() });
  }
  useLayoutEffect(() => {
    if (!sourceFocus || sourceFocus.threadId !== historyId) return;
    const body = conversation.current?.querySelector(`[data-response-message="${CSS.escape(sourceFocus.messageId)}"]`);
    const range = body && rangeForResponse(body, sourceFocus);
    const panel = conversation.current?.closest(".annotation-scroll");
    if (range && panel) panel.scrollTop += range.getBoundingClientRect().top - panel.getBoundingClientRect().top - 48;
  }, [sourceFocus, historyId]);
  async function sendSelectionReply(text, selections) {
    if (busy || pending) return false;
    const success = await onAsk(a.id, text, { responseSelections: selections, expectedThreadId: a.activeThreadId });
    if (success) {
      try {
        const stored = JSON.parse(sessionStorage.getItem(draftKey));
        if (stored?.selectionReply?.selection.id === selections[0]?.id && stored.selectionReply.text === text)
          sessionStorage.setItem(draftKey, JSON.stringify({ ...stored, selectionReply: null }));
      } catch {}
      setHistoryId(a.activeThreadId);
      requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: "nearest", behavior: "instant" }));
    }
    return success;
  }
  async function ask() {
    if (!canAsk || busy || pending) return;
    const submitted = reply;
    const selections = responseSelections;
    const success = await onAsk(a.id, reply, { responseSelections: selections, expectedThreadId: a.activeThreadId });
    if (success) {
      try {
        const stored = JSON.parse(sessionStorage.getItem(draftKey));
        if (stored)
          sessionStorage.setItem(
            draftKey,
            JSON.stringify({ ...stored, reply: stored.reply === submitted ? "" : stored.reply, responseSelections: (stored.responseSelections || []).filter((selection) => !selections.some((item) => item.id === selection.id && item.comment === selection.comment)) }),
          );
      } catch {}
      setReply((current) => (current === submitted ? "" : current));
      setResponseSelections((current) => current.filter((selection) => !selections.some((item) => item.id === selection.id && item.comment === selection.comment)));
      requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: "nearest", behavior: "instant" }));
    }
  }
  return (
    <div className="thread-view">
      <div className="thread-actions">
        <button
          className={`icon-button ${a.resolved ? "active" : ""}`}
          title={a.resolved ? "Reopen annotation" : "Resolve annotation"}
          onClick={() => onUpdate(a.id, { resolved: !a.resolved })}
        >
          <Check size={16} />
        </button>
        <button
          className="icon-button danger"
          title="Delete annotation"
          onClick={() => {
            if (
              window.confirm(
                "Delete this annotation and its conversation history?",
              )
            )
              onDelete(a.id);
          }}
        >
          <Trash2 size={15} />
        </button>
      </div>
      <SelectionParts parts={parts} color={a.color} onJump={onJump} />
      {!archived && (
        <button
          className="text-button add-selection"
          disabled={busy}
          onClick={() => onAddSelection(a)}
        >
          <Plus size={14} /> Add selection
        </button>
      )}
      <div className="original-note">
        <div className="eyebrow">
          <span>Your annotation</span>
          <button
            className="icon-button"
            title="Edit original annotation"
            disabled={archived}
            onClick={() => setEditing(!editing)}
          >
            <Pencil size={14} />
          </button>
        </div>
        {editing && !archived ? (
          <>
            <MarkdownEditor
              aria-label="Edit original annotation"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <p className="small-hint">
              A fresh thread will start. Previous answers stay in the thread
              history.
            </p>
            <div className="draft-actions">
              <button
                className="button secondary"
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>
              <button
                className="button primary"
                disabled={busy}
                onClick={async () => {
                  if (
                    await onUpdate(a.id, {
                      note,
                      restart: true,
                      expectedVersion: a.version,
                    })
                  )
                    setEditing(false);
                }}
              >
                Save & restart
              </button>
            </div>
          </>
        ) : (
          <MarkdownContent className="note-markdown" onPaperLink={onPaperLink}>
            {displayedNote || "Highlight without a note"}
          </MarkdownContent>
        )}
      </div>
      <details className="context-details">
        <summary>Context shared with the agent</summary>
        {parts.map((part, index) => (
          <div key={part.id}>
            <strong>
              Selection {index + 1} · Page {part.anchor.page}
              {part.context?.section && ` · ${part.context.section.title}`}
            </strong>
            <p>
              {part.context?.paragraph ||
                "No text layer. The selected region is supplied as an image."}
            </p>
            {part.context?.after && (
              <p className="muted">{part.context.after}</p>
            )}
          </div>
        ))}
      </details>
      {a.threads.length > 1 && (
        <select
          className="thread-history"
          aria-label="Thread history"
          value={thread.id}
          onChange={(e) => setHistoryId(e.target.value)}
        >
          {[...a.threads].reverse().map((t) => (
            <option key={t.id} value={t.id}>
              Thread {t.version}
              {t.id === a.activeThreadId ? " · current" : " · archived"}
            </option>
          ))}
        </select>
      )}
      <div className="conversation" ref={conversation}>
        {thread.messages.map((message) => (
          <div key={message.id} className={`message ${message.role}`} data-message-id={message.id}>
            <div
              className="message-meta"
              data-unread-reply-id={unreadIds.has(message.id) ? message.id : undefined}
            >
              <span>
                {message.role === "user"
                  ? "You"
                  : message.provider === "codex"
                    ? "Codex"
                    : message.provider === "claude"
                      ? "Claude Code"
                      : "Your agent"}
              </span>
              {message.role === "user" && message.requestId && (
                <button
                  className="icon-button danger"
                  title="Delete question"
                  aria-label="Delete question"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Delete this submitted question and its answer? The highlight, saved annotation, and other questions will stay.",
                      )
                    )
                      onRequest(message.requestId, "delete");
                  }}
                >
                  <Trash2 size={14} />
                </button>
              )}
              {message.role === "assistant" && (
                <span>
                  {isSelectableResponse(message)
                    ? "Answered"
                    : message.state === "queued"
                      ? "Waiting"
                      : message.state === "running"
                        ? "Thinking"
                        : message.state}
                </span>
              )}
            </div>
            {message.responseSelections?.length > 0 && <ResponseQuotes selections={message.responseSelections} onView={viewResponseSelection} />}
            {message.text && message.text !== message.error && (
              <div className={message.role === "assistant" ? "agent-response-body" : undefined} data-response-message={isSelectableResponse(message) ? message.id : undefined}>
                <MarkdownContent onPaperLink={onPaperLink} flashLinks={message.role === "assistant"}>
                  {message.text}
                </MarkdownContent>
              </div>
            )}
            {message.role === "assistant" &&
              ["queued", "running"].includes(message.state) && (
                <div className="waiting">
                  <LoaderCircle size={14} className="spin" />
                  <span>
                    {message.provider === "manual"
                      ? "Waiting for your connected agent. Run braid poll to receive this question."
                      : message.state === "queued"
                        ? "Question queued…"
                        : "Reading the annotated context…"}
                  </span>
                  <button
                    className="icon-button"
                    title="Cancel answer"
                    onClick={() => onRequest(message.requestId, "cancel")}
                  >
                    <Square size={12} />
                  </button>
                </div>
              )}
            {["failed", "cancelled"].includes(message.state) && (
              <div className="request-error">
                <p>
                  {message.error ||
                    (message.state === "cancelled"
                      ? "Answer cancelled."
                      : "The agent could not answer.")}
                </p>
                {!archived && !pending && (
                  <button
                    className="text-button"
                    onClick={() => onRequest(message.requestId, "retry")}
                  >
                    <RefreshCw size={13} /> Retry
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      <ResponseSelectionTools annotation={a} historyId={historyId} containerRef={conversation} attached={responseSelections} draftReply={selectionReply} setDraftReply={setSelectionReply} onAdd={addResponseSelection} onSend={sendSelectionReply} canSend={!busy && !pending} focus={sourceFocus} onClearFocus={clearSourceFocus} visible={trackReads} />
      {responseError && <p className="form-error response-error" role="alert">{responseError}</p>}
      {!archived && (
        <div className="reply-composer">
          <label className="field-label" htmlFor="followup">
            {hasMessages
              ? "Continue the conversation"
              : "Ask about this annotation"}
          </label>
          {responseSelections.length > 0 && <ResponseQuotes selections={responseSelections} onView={viewResponseSelection} canSend={!busy && !pending}
            onRemove={(id) => { setResponseSelections((items) => items.filter((item) => item.id !== id)); setResponseError(""); }}
            onComment={(id, comment) => setResponseSelections((items) => items.map((item) => item.id === id ? { ...item, comment } : item))}
            onReply={async (selection) => {
              if (await sendSelectionReply(selection.comment, [{ ...selection, comment: "" }])) {
                setResponseSelections((items) => items.filter((item) => item.id !== selection.id || item.comment !== selection.comment));
                try {
                  const stored = JSON.parse(sessionStorage.getItem(draftKey));
                  if (stored) sessionStorage.setItem(draftKey, JSON.stringify({ ...stored, responseSelections: (stored.responseSelections || []).filter((item) => item.id !== selection.id || item.comment !== selection.comment) }));
                } catch {}
              }
            }} />}
          <MarkdownEditor
            id="followup"
            inputRef={replyInput}
            placeholder={hasMessages ? "Ask a follow-up…" : "Ask a question…"}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                ask();
              }
            }}
          />
          <div className="reply-actions">
            {!hasMessages && a.note.trim() && !pending && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => onAsk(a.id, a.note)}
              >
                Ask original question
              </button>
            )}
            <button
              className="button primary"
              disabled={busy || Boolean(pending) || !canAsk}
              onClick={ask}
            >
              Ask agent <ArrowUp size={14} />
            </button>
          </div>
          {pending && <p className="small-hint">An answer is pending. You can prepare your next question and collect response selections here.</p>}
        </div>
      )}
      {archived && (
        <p className="archive-notice">
          Archived thread. Choose the current thread to ask another question.
        </p>
      )}
      <div ref={bottom} />
    </div>
  );
}
