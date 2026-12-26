// Popup menu (context menu and ⋯ menus). Arrow keys, Home/End, type-ahead, Esc, Tab to close.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}
export type MenuEntry = MenuItem | 'separator';

export type MenuAnchor = { x: number; y: number } | HTMLElement;

export function Menu({
  anchor,
  items,
  onClose,
  label,
  align = 'start',
}: {
  anchor: MenuAnchor;
  items: MenuEntry[];
  onClose: () => void;
  label: string;
  /** For element anchors: align the menu's left (start) or right (end) edge with the anchor. */
  align?: 'start' | 'end';
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const el = ref.current!;
    const { width, height } = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left: number;
    let top: number;
    if (anchor instanceof HTMLElement) {
      const r = anchor.getBoundingClientRect();
      left = align === 'end' ? r.right - width : r.left;
      top = r.bottom + 4;
      if (top + height > vh - 8) top = r.top - height - 4;
    } else {
      left = anchor.x;
      top = anchor.y;
      if (top + height > vh - 8) top = anchor.y - height;
    }
    left = Math.max(8, Math.min(left, vw - width - 8));
    top = Math.max(8, Math.min(top, vh - height - 8));
    setPos({ left, top });
  }, [anchor, align]);

  // The element that had focus when the menu was requested (rendering happens before the menu steals focus).
  const openerRef = useRef<HTMLElement | null>(null);
  if (openerRef.current === null && typeof document !== 'undefined') {
    const a = document.activeElement;
    openerRef.current = anchor instanceof HTMLElement ? anchor : a instanceof HTMLElement && a !== document.body ? a : null;
  }

  useEffect(() => {
    const menuEl = ref.current;
    const returnTo = openerRef.current;
    itemEls()[0]?.focus();
    function onDown(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    }
    function onScroll(e: Event) {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    }
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', closeRef.current);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', closeRef.current);
      document.removeEventListener('scroll', onScroll, true);
      const active = document.activeElement;
      const lost = !active || active === document.body || (menuEl !== null && menuEl.contains(active));
      if (lost && returnTo && document.contains(returnTo)) returnTo.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function itemEls(): HTMLButtonElement[] {
    return Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? []);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const els = itemEls();
    const i = els.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (n: number) => els[(n + els.length) % els.length]?.focus();
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focus(i + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focus(i < 0 ? els.length - 1 : i - 1);
        break;
      case 'Home':
        e.preventDefault();
        focus(0);
        break;
      case 'End':
        e.preventDefault();
        focus(els.length - 1);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        onClose();
        break;
      case 'Tab':
        e.preventDefault();
        onClose();
        break;
      default:
        if (e.key.length === 1 && /\S/.test(e.key)) {
          const k = e.key.toLowerCase();
          const start = i + 1;
          for (let n = 0; n < els.length; n++) {
            const el = els[(start + n) % els.length];
            if (el.textContent?.trim().toLowerCase().startsWith(k)) {
              el.focus();
              break;
            }
          }
        }
    }
  }

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className="dash-menu"
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it, idx) =>
        it === 'separator' ? (
          <div key={`sep${idx}`} role="separator" className="dash-menu__sep" />
        ) : (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={it.disabled}
            className={`dash-menu__item${it.danger ? ' dash-menu__item--danger' : ''}`}
            onClick={() => {
              onClose();
              it.onSelect();
            }}
          >
            <span className="dash-menu__icon">{it.icon}</span>
            <span className="dash-menu__label">{it.label}</span>
            {it.hint && <span className="dash-menu__hint">{it.hint}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
