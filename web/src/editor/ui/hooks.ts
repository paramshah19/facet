// Small React hooks shared by the editor chrome.
import { useEffect, useReducer, useState } from 'react';
import { listCommands, onCommandsChanged, type Command } from '../commands';
import { useEditor } from '../state/store';

/** Re-renders on every document change and returns the version counter. */
export function useDocVersion(): number {
  return useEditor((s) => s.docVersion);
}

/** Registered commands; re-renders when commands are added or removed. */
export function useCommands(): Command[] {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onCommandsChanged(bump), []);
  return listCommands();
}

/** Closes something when the user presses Escape or clicks outside `ref`. */
export function useDismiss(open: boolean, onClose: () => void, ref: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [open, onClose, ref]);
}

export function useToggle(initial = false): [boolean, () => void, (v: boolean) => void] {
  const [v, set] = useState(initial);
  return [v, () => set((x) => !x), set];
}
