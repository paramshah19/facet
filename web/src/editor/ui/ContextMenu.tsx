// Canvas / layers context menu, built from commands flagged `contextMenu`.
import { useLayoutEffect, useRef, useState } from 'react';
import { formatShortcut, runCommand, type Command } from '../commands';
import { useEditor } from '../state/store';
import { useCommands, useDismiss } from './hooks';

const ORDER: Command['group'][] = ['edit', 'object', 'arrange', 'component', 'layout', 'text', 'view', 'file', 'plugin'];

export function ContextMenu() {
  const pos = useEditor((s) => s.contextMenu);
  const commands = useCommands();
  const ref = useRef<HTMLDivElement>(null);
  const [adj, setAdj] = useState<{ x: number; y: number } | null>(null);
  const close = () => useEditor.getState().set({ contextMenu: null });
  useDismiss(!!pos, close, ref);

  useLayoutEffect(() => {
    if (!pos || !ref.current) return setAdj(null);
    const r = ref.current.getBoundingClientRect();
    const x = Math.min(pos.x, window.innerWidth - r.width - 8);
    const y = Math.min(pos.y, window.innerHeight - r.height - 8);
    setAdj({ x: Math.max(8, x), y: Math.max(8, y) });
  }, [pos, commands.length]);

  if (!pos) return null;
  const items = commands
    .filter((c) => c.contextMenu && (!c.enabled || c.enabled()))
    .sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group));
  if (!items.length) return null;
  let last: string | null = null;
  return (
    <div
      ref={ref}
      className="ed-menu ed-context-menu"
      role="menu"
      aria-label="Context menu"
      style={{ left: adj?.x ?? pos.x, top: adj?.y ?? pos.y, visibility: adj ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((c) => {
        const sep = last !== null && last !== c.group;
        last = c.group;
        return (
          <div key={c.id}>
            {sep && <div className="ed-menu-sep" role="separator" />}
            <button
              role="menuitem"
              className="ed-menu-item"
              onClick={() => {
                close();
                runCommand(c.id);
              }}
            >
              <span className="ed-menu-label">{c.label}</span>
              {c.shortcut && <span className="ed-menu-kbd">{formatShortcut(c.shortcut)}</span>}
            </button>
          </div>
        );
      })}
    </div>
  );
}
