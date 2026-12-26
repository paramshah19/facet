// Small building blocks shared by the board chrome: tooltip, popover trigger, dark menu list.
import { useRef, useState, type ReactNode } from 'react';
import { useDismiss } from '../../editor/ui/hooks';

export function Tip({ label, kbd, side = 'top', children }: { label: string; kbd?: string; side?: 'top' | 'bottom'; children: ReactNode }) {
  return (
    <span className="jam-tipwrap">
      {children}
      <span className="jam-tip" data-side={side} role="presentation" aria-hidden="true">
        {label}
        {kbd && <kbd>{kbd}</kbd>}
      </span>
    </span>
  );
}

/** A trigger button plus a popover. `render` receives close(). Dismisses on Esc or an outside click. */
export function Drop({
  trigger,
  label,
  render,
  className = '',
  side = 'bottom',
  align = 'start',
  disabled,
  kbd,
  popClass = '',
}: {
  trigger: ReactNode;
  label: string;
  render: (close: () => void) => ReactNode;
  className?: string;
  side?: 'top' | 'bottom';
  align?: 'start' | 'center' | 'end';
  disabled?: boolean;
  kbd?: string;
  popClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(open, close, ref);
  return (
    <div className={`jam-drop ${className}`} ref={ref}>
      {open ? (
        <button type="button" className="jam-tbtn" aria-label={label} aria-haspopup="true" aria-expanded onClick={close}>
          {trigger}
        </button>
      ) : (
        <Tip label={label} kbd={kbd} side={side === 'bottom' ? 'top' : 'bottom'}>
          <button type="button" className="jam-tbtn" aria-label={label} aria-haspopup="true" aria-expanded={false} disabled={disabled} onClick={() => setOpen(true)}>
            {trigger}
          </button>
        </Tip>
      )}
      {open && (
        <div className={`jam-pop jam-pop--${side} jam-pop--${align} ${popClass}`} role="group" aria-label={label}>
          {render(close)}
        </div>
      )}
    </div>
  );
}

export interface ListItem {
  label: string;
  icon?: ReactNode;
  active?: boolean;
  kbd?: string;
  disabled?: boolean;
  onSelect: () => void;
}

export function MenuList({ items, onDone, role = 'menu' }: { items: (ListItem | 'sep')[]; onDone?: () => void; role?: string }) {
  return (
    <div className="jam-list" role={role}>
      {items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="jam-sep-h" role="separator" />
        ) : (
          <button
            key={it.label}
            type="button"
            role={it.active === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={it.active}
            className="jam-li"
            disabled={it.disabled}
            onClick={() => {
              it.onSelect();
              onDone?.();
            }}
          >
            <span className="jam-li-check">{it.active ? '✓' : ''}</span>
            {it.icon && <span className="jam-li-icon">{it.icon}</span>}
            <span className="jam-li-label">{it.label}</span>
            {it.kbd && <span className="jam-li-kbd">{it.kbd}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function Swatches({ rows, value, onPick }: { rows: { name: string; hex: string }[][]; value: string | null; onPick: (hex: string) => void }) {
  return (
    <div className="jam-swatches">
      {rows.map((row, i) => (
        <div className="jam-swrow" key={i}>
          {row.map((s) => (
            <button
              key={s.hex + s.name}
              type="button"
              className="jam-sw"
              aria-label={s.name}
              aria-pressed={value?.toLowerCase() === s.hex}
              title={s.name}
              style={{ background: s.hex }}
              onClick={() => onPick(s.hex)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
