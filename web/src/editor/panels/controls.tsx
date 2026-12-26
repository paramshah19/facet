// Small dense controls used across the properties panel. CSS: Panels.css (prefix `pp-`).
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { evaluateExpression } from './expr';
import { MIXED, type Mixed } from './hooks';

export type NumberChange = (map: (current: number) => number, phase: 'start' | 'continue') => void;

export interface NumberFieldProps {
  value: Mixed<number>;
  onChange: NumberChange;
  /** Accessible name. */
  label: string;
  /** Visible label or icon; dragging it scrubs the value. */
  icon?: ReactNode;
  min?: number;
  max?: number;
  /** Units per scrubbed pixel / arrow press. */
  step?: number;
  /** Decimal places shown. */
  precision?: number;
  suffix?: string;
  /** Display transform (e.g. 0..1 opacity shown as 0..100 %). */
  scale?: number;
  disabled?: boolean;
  className?: string;
  title?: string;
}

function format(v: number, precision: number): string {
  const r = Math.round(v * 10 ** precision) / 10 ** precision;
  return String(Object.is(r, -0) ? 0 : r);
}

/**
 * Number input: type a value or an expression (`100/2`, `+10`), ArrowUp/Down (±1, Shift ±10),
 * drag the label to scrub. Mixed values show "Mixed"; edits then apply relative per node.
 */
export function NumberField({
  value,
  onChange,
  label,
  icon,
  min = -Infinity,
  max = Infinity,
  step = 1,
  precision = 2,
  suffix = '',
  scale = 1,
  disabled,
  className,
  title,
}: NumberFieldProps) {
  const display = value === MIXED ? 'Mixed' : format(value * scale, precision) + suffix;
  const [text, setText] = useState(display);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const id = useId();
  useEffect(() => {
    if (!focused) setText(display);
  }, [display, focused]);
  // Select the whole value right after focus renders. Doing it in a layout effect (not a later animation
  // frame) means typing straight after focusing replaces the value instead of being appended to it.
  useLayoutEffect(() => {
    if (focused) inputRef.current?.select();
  }, [focused]);

  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const commit = () => {
    if (text === display) return;
    const base = value === MIXED ? 0 : value * scale;
    const isRelative = /^[+*/]/.test(text.trim());
    const v = evaluateExpression(text, base);
    if (v === null) {
      setText(display);
      return;
    }
    if (value === MIXED && isRelative) {
      // relative edit applied to each node's own value
      const op = text.trim()[0];
      const operand = evaluateExpression(text.trim().slice(1), 0)!;
      onChange((cur) => {
        const c = cur * scale;
        const r = op === '+' ? c + operand : op === '*' ? c * operand : c / operand;
        return clamp(r / scale);
      }, 'start');
    } else onChange(() => clamp(v / scale), 'start');
  };

  const nudge = (delta: number) => {
    onChange((cur) => clamp(cur + delta / scale), 'start');
  };

  // scrub on the label
  const scrub = useRef<{ x: number; acc: number; started: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    scrub.current = { x: e.clientX, acc: 0, started: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = scrub.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    s.x = e.clientX;
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    s.acc += dx * step * mult;
    const whole = s.acc;
    if (Math.abs(whole) < (precision === 0 ? 1 : step * 0.1)) return;
    const d = precision === 0 ? Math.trunc(whole) : whole;
    s.acc -= d;
    onChange((cur) => clamp(cur + d / scale), s.started ? 'continue' : 'start');
    s.started = true;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!scrub.current) return;
    (e.target as Element).releasePointerCapture?.(e.pointerId);
    if (!scrub.current.started) inputRef.current?.focus();
    scrub.current = null;
  };

  return (
    <div className={`pp-num${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`} title={title ?? label}>
      {icon !== undefined && (
        <label
          htmlFor={id}
          className="pp-num-label"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {icon}
        </label>
      )}
      <input
        id={id}
        ref={inputRef}
        className="pp-num-input"
        aria-label={label}
        value={focused ? text : display}
        disabled={disabled}
        inputMode="decimal"
        spellCheck={false}
        onFocus={() => {
          setFocused(true);
          setText(value === MIXED ? '' : format(value * scale, precision));
        }}
        onBlur={() => {
          if (!cancelled.current) commit();
          cancelled.current = false;
          setFocused(false);
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            cancelled.current = true;
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const d = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1) * (step < 1 && !e.shiftKey ? step * 10 : 1);
            nudge(d);
            requestAnimationFrame(() => {
              const el = inputRef.current;
              if (el && document.activeElement === el) el.select();
            });
          }
          e.stopPropagation();
        }}
      />
    </div>
  );
}

export function Section({
  title,
  children,
  actions,
  empty,
}: {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  /** Collapsed look (no body), e.g. an empty "Effects" section with just a + button. */
  empty?: boolean;
}) {
  return (
    <section className={`pp-section${empty ? ' is-empty' : ''}`} aria-label={title}>
      <header className="pp-section-head">
        <h3 className="pp-section-title">{title}</h3>
        {actions && <div className="pp-section-actions">{actions}</div>}
      </header>
      {!empty && <div className="pp-section-body">{children}</div>}
    </section>
  );
}

export function IconButton({
  label,
  children,
  onClick,
  active,
  disabled,
  className,
  ...rest
}: {
  label: string;
  children: ReactNode;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  return (
    <button
      type="button"
      className={`pp-icon-btn${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      title={label}
      onClick={onClick}
      disabled={disabled}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
  disabled,
}: {
  value: Mixed<T>;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <select
      className={`pp-select${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
      value={value === MIXED ? '' : value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as T)}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {value === MIXED && (
        <option value="" disabled>
          Mixed
        </option>
      )}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Row of mutually exclusive icon buttons. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: Mixed<T>;
  options: readonly { value: T; label: string; icon: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="pp-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.label}
          title={o.label}
          disabled={disabled}
          className={`pp-seg-btn${value === o.value ? ' is-active' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.icon}
        </button>
      ))}
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: Mixed<boolean>;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = checked === MIXED;
  }, [checked]);
  return (
    <label className="pp-check">
      <input
        ref={ref}
        type="checkbox"
        checked={checked === true}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

/** Text input that commits on Enter/blur. */
export function TextField({
  value,
  onCommit,
  label,
  className,
  placeholder,
  disabled,
}: {
  value: string;
  onCommit: (v: string) => void;
  label: string;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(value);
  }, [value, focused]);
  return (
    <input
      className={`pp-text${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
      placeholder={placeholder}
      value={text}
      disabled={disabled}
      spellCheck={false}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        if (text !== value) onCommit(text);
      }}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setText(value);
          setTimeout(() => (e.target as HTMLInputElement).blur());
        }
      }}
    />
  );
}
