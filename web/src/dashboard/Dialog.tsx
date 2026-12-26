// Modal dialog with focus trap, Esc to close and focus restore. Never use window.confirm.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconClose } from '../app/icons';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Dialog({
  title,
  description,
  onClose,
  children,
  footer,
  onSubmit,
  width = 420,
}: {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  /** When set, the body is a <form> and Enter submits. */
  onSubmit?: () => void;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const root = ref.current!;
    // Focus the first form field, else the first button that isn't the close icon.
    const first =
      root.querySelector<HTMLElement>('[data-autofocus]') ??
      root.querySelector<HTMLElement>('input:not([disabled]), select, textarea') ??
      root.querySelector<HTMLElement>('.dash-dialog__footer button:not([disabled])') ??
      root;
    first.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === firstEl || document.activeElement === root)) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    }
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  const body = (
    <>
      <div className="dash-dialog__head">
        <h2 id={titleId} className="dash-dialog__title">
          {title}
        </h2>
        <button type="button" className="dash-iconbtn" aria-label="Close dialog" onClick={onClose}>
          <IconClose />
        </button>
      </div>
      {description && (
        <div id={descId} className="dash-dialog__desc">
          {description}
        </div>
      )}
      {children && <div className="dash-dialog__body">{children}</div>}
      {footer && <div className="dash-dialog__footer">{footer}</div>}
    </>
  );

  return createPortal(
    <div
      className="dash-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        className="dash-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        style={{ width }}
      >
        {onSubmit ? (
          <form
            noValidate
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              onSubmit();
            }}
          >
            {body}
          </form>
        ) : (
          body
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Confirm dialog for destructive actions. `onConfirm` may be async; the button shows progress. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = true,
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={title}
      description={message}
      onClose={busy ? () => {} : onClose}
      footer={
        <>
          <button type="button" className="dash-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            data-autofocus
            className={`dash-btn ${danger ? 'dash-btn--danger' : 'dash-btn--primary'}`}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } catch {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    />
  );
}

/** Single text field dialog (create team, new project, rename project). */
export function PromptDialog({
  title,
  label,
  initial = '',
  submitLabel,
  placeholder,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initial?: string;
  submitLabel: string;
  placeholder?: string;
  onSubmit: (value: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const errId = useId();
  async function submit() {
    const v = value.trim();
    if (!v) {
      setError('Enter a name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(v);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={title}
      onClose={busy ? () => {} : onClose}
      onSubmit={submit}
      footer={
        <>
          <button type="button" className="dash-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="dash-btn dash-btn--primary" disabled={busy}>
            {busy ? 'Saving…' : submitLabel}
          </button>
        </>
      }
    >
      <label className="dash-field" htmlFor={inputId}>
        <span className="dash-field__label">{label}</span>
        <input
          id={inputId}
          className="dash-input"
          value={value}
          placeholder={placeholder}
          maxLength={120}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => e.target.select()}
        />
      </label>
      {error && (
        <p id={errId} className="dash-field__error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
