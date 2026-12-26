// Floating panel anchored next to a control (to the left of the properties panel).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function Popover({
  anchor,
  onClose,
  title,
  children,
  width = 240,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: 0 });

  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      if (!anchor || !el) return;
      const a = anchor.getBoundingClientRect();
      const h = el.offsetHeight;
      let left = a.left - width - 12;
      if (left < 8) left = Math.min(window.innerWidth - width - 8, a.right + 8);
      const top = Math.max(8, Math.min(window.innerHeight - h - 8, a.top - 40));
      setPos({ left, top });
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [anchor, width]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      // clicks inside another popover opened from this one (nested pickers) keep this open
      if ((t as Element).closest?.('.pp-popover')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        anchor?.focus();
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [anchor, onClose]);

  useEffect(() => {
    // move focus into the popover for keyboard users
    const first = ref.current?.querySelector<HTMLElement>('button, input, select, [tabindex="0"]');
    first?.focus({ preventScroll: true });
  }, []);

  return createPortal(
    <div
      ref={ref}
      className="pp-popover"
      role="dialog"
      aria-label={title}
      style={{ left: pos.left, top: pos.top, width }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="pp-popover-head">
        <span>{title}</span>
        <button type="button" className="pp-icon-btn" aria-label="Close" title="Close" onClick={onClose}>
          <svg width="12" height="12" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6" fill="none" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      {children}
    </div>,
    document.body,
  );
}
