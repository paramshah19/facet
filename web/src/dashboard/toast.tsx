// Tiny toast system: useToast().show('Renamed') / .error('Could not rename').
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { IconClose } from '../app/icons';
import { IconAlert, IconCheck } from './icons';

type Kind = 'info' | 'error';
interface Toast {
  id: number;
  kind: Kind;
  message: string;
  action?: { label: string; run: () => void };
}

interface ToastApi {
  show(message: string, action?: Toast['action']): void;
  error(message: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const push = useCallback(
    (kind: Kind, message: string, action?: Toast['action']) => {
      const id = nextId.current++;
      setToasts((t) => [...t.slice(-3), { id, kind, message, action }]);
      window.setTimeout(() => dismiss(id), kind === 'error' ? 6000 : 4000);
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({ show: (m, a) => push('info', m, a), error: (m) => push('error', m) }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="dash-toasts" role="region" aria-label="Notifications">
        <div aria-live="polite" aria-atomic="false">
          {toasts.map((t) => (
            <div key={t.id} className={`dash-toast dash-toast--${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
              <span className="dash-toast__icon">{t.kind === 'error' ? <IconAlert /> : <IconCheck />}</span>
              <span className="dash-toast__msg">{t.message}</span>
              {t.action && (
                <button
                  type="button"
                  className="dash-toast__action"
                  onClick={() => {
                    t.action!.run();
                    dismiss(t.id);
                  }}
                >
                  {t.action.label}
                </button>
              )}
              <button type="button" className="dash-iconbtn dash-toast__close" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
                <IconClose size={14} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

/** Human message for a failed request. */
export function errorMessage(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  if (e instanceof Error && e.message && e.message !== 'Failed to fetch') return e.message;
  if (e instanceof TypeError) return 'Cannot reach the Facet server. Check your connection.';
  return fallback;
}
