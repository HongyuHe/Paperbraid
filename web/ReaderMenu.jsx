import React, { useEffect, useRef, useState } from "react";
import { Cloud, MoreHorizontal, Plus, Settings } from "lucide-react";

export default function ReaderMenu({ onOpen, onSettings, onSync }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  useEffect(() => {
    if (!open) return;
    root.current.querySelector('[role="menuitem"]')?.focus();
    const dismiss = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  return (
    <div
      className="reader-menu"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current.focus();
        }
        if (open && ["ArrowDown", "ArrowUp"].includes(event.key)) {
          event.preventDefault();
          const items = [...root.current.querySelectorAll('[role="menuitem"]')];
          const at = items.indexOf(document.activeElement);
          items[
            (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
              items.length
          ]?.focus();
        }
      }}
    >
      <button
        className="icon-button"
        ref={trigger}
        aria-label="Reader menu"
        title="Reader menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={19} />
      </button>
      {open && (
        <div className="dropdown" role="menu" aria-label="Reader actions">
          {[
            [Plus, "Open paper", onOpen],
            [Settings, "Settings", onSettings],
            [Cloud, "Sync", onSync],
          ].map(([Icon, label, action]) => (
            <button
              key={label}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                action();
              }}
            >
              <Icon size={15} /> {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
