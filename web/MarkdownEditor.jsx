import React, { useRef, useState } from "react";
import MarkdownContent from "./MarkdownContent.jsx";
import { Bold, Italic, Code, Link, List, ListOrdered } from "lucide-react";
import { continueMarkdown, formatMarkdown } from "../shared/markdown-editing.js";

export default function MarkdownEditor({ inputRef, value, onChange, onKeyDown, ...props }) {
  const ownRef = useRef(null);
  const ref = inputRef || ownRef;
  const [preview, setPreview] = useState(false);
  function apply(edit) {
    if (!edit) return;
    const input = ref.current;
    if (input.disabled || input.readOnly) return;
    input.focus();
    input.setSelectionRange(edit.start, edit.end);
    const changed = document.execCommand("insertText", false, edit.text);
    if (!changed) {
      input.setRangeText(edit.text, edit.start, edit.end, "end");
      onChange({ target: input, currentTarget: input });
    }
    if (edit.selectStart !== undefined) requestAnimationFrame(() => input.setSelectionRange(edit.start + edit.selectStart, edit.start + edit.selectEnd));
  }
  function format(action) {
    const input = ref.current;
    apply(formatMarkdown(value, input.selectionStart, input.selectionEnd, action));
  }
  const actions = [
    ["bold", "Bold (⌘/Ctrl+B)", <Bold size={14} />],
    ["italic", "Italic (⌘/Ctrl+I)", <Italic size={14} />],
    ["code", "Inline code", <Code size={14} />],
    ["link", "Insert link (⌘/Ctrl+K)", <Link size={14} />],
    ["bullet", "Bullet list", <List size={14} />],
    ["ordered", "Numbered list", <ListOrdered size={14} />],
    ["math", "Inline LaTeX equation", <span>x²</span>],
    ["blockmath", "Block LaTeX equation", <span>∑</span>],
  ];
  return (
    <div className="markdown-editor">
      <div className="markdown-editor-tabs">
        <button
          type="button"
          aria-label="Write Markdown"
          aria-pressed={!preview}
          onClick={() => {
            setPreview(false);
            requestAnimationFrame(() => ref.current?.focus());
          }}
        >Write</button>
        <button
          type="button"
          aria-label="Preview Markdown"
          aria-pressed={preview}
          onClick={() => setPreview(true)}
        >Preview</button>
      </div>
      {!preview && <div className="markdown-toolbar" role="group" aria-label="Markdown formatting">
        {actions.map(([action, label, icon]) => <button key={action} type="button" title={label} aria-label={label} disabled={props.disabled || props.readOnly} onMouseDown={(event) => event.preventDefault()} onClick={() => format(action)}>{icon}</button>)}
      </div>}
      <textarea {...props} ref={ref} value={value} onChange={onChange} hidden={preview} onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        if ((event.metaKey || event.ctrlKey) && !event.altKey) {
          const action = { b: "bold", i: "italic", k: "link" }[event.key.toLowerCase()];
          if (action) { event.preventDefault(); format(action); }
        } else if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
          const edit = continueMarkdown(value, event.currentTarget.selectionStart, event.currentTarget.selectionEnd);
          if (edit) { event.preventDefault(); apply(edit); }
        }
      }} />
      {preview && (
        <div className="markdown-preview" aria-label="Annotation preview">
          <MarkdownContent>{value}</MarkdownContent>
        </div>
      )}
      {!preview && <p className="markdown-editor-hint">$inline$ · $$ block $$ · Enter continues lists; Enter on an empty item ends the list.</p>}
    </div>
  );
}
