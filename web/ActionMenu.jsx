import React, { useLayoutEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";

export default function ActionMenu({ className, label, menuLabel = label, items }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const menu = useRef(null);
  useLayoutEffect(() => {
    if (!open) return;
    const popup = menu.current;
    const container = root.current;
    let anchor;
    const position = () => {
      anchor = container.getBoundingClientRect();
      const { width, height } = popup.getBoundingClientRect();
      const fitsBelow = anchor.bottom + height + 12 <= window.innerHeight;
      const beside = !fitsBelow && anchor.top < height + 12 && anchor.right + width + 12 <= window.innerWidth;
      const left = beside ? anchor.right + 4 : anchor.right - width;
      const top = beside ? anchor.top : fitsBelow ? anchor.bottom + 4 : anchor.top - height - 4;
      popup.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
      popup.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
    };
    position();
    popup.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(popup);
    const dismiss = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    const onScroll = () => {
      const current = container.getBoundingClientRect();
      if (current.top !== anchor.top || current.left !== anchor.left) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", position);
      observer.disconnect();
    };
  }, [open]);
  return (
    <div
      className={className}
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current.focus({ preventScroll: true });
        }
        if (open && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          event.preventDefault();
          const buttons = [...menu.current.querySelectorAll('[role="menuitem"]')];
          const at = buttons.indexOf(document.activeElement);
          if (event.key === "Home") buttons[0].focus();
          else if (event.key === "End") buttons.at(-1).focus();
          else buttons[(at + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length].focus();
        }
      }}
    >
      <button
        className="icon-button"
        ref={trigger}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onKeyDown={(event) => {
          if (!open && event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        onMouseDown={(event) => { if (open) event.preventDefault(); }}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={19} />
      </button>
      {open && (
        <div className="dropdown action-menu" ref={menu} role="menu" aria-label={menuLabel}>
          {items.map(([Icon, label, action]) => (
            <button
              key={label}
              role="menuitem"
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setOpen(false);
                trigger.current.focus({ preventScroll: true });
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
