// Keyboard shortcut overlay (from the main menu, the help button or Ctrl+/).
import { useEffect } from 'react';
import { Modal } from '../../collab/Modal';
import { useBoardUi } from './boardUi';

const SECTIONS: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Tools',
    rows: [
      ['Select', 'V'],
      ['Hand', 'H (or hold Space)'],
      ['Marker', 'M'],
      ['Sticky note', 'S'],
      ['Shapes', 'O'],
      ['Connector', 'Shift+C'],
      ['Text', 'T'],
      ['Section', 'Shift+S'],
      ['Comment', 'C'],
    ],
  },
  {
    title: 'Edit',
    rows: [
      ['Undo', 'Ctrl+Z'],
      ['Redo', 'Ctrl+Shift+Z'],
      ['Duplicate', 'Ctrl+D'],
      ['Copy / paste', 'Ctrl+C / Ctrl+V'],
      ['Select all', 'Ctrl+A'],
      ['Delete', 'Delete or Backspace'],
      ['Bold', 'Ctrl+B'],
      ['Nudge', 'Arrow keys'],
    ],
  },
  {
    title: 'View',
    rows: [
      ['Zoom in / out', 'Ctrl+scroll, + / -'],
      ['Zoom to fit', 'Shift+1'],
      ['Zoom to selection', 'Shift+2'],
      ['Zoom to 100%', 'Shift+0'],
      ['Pan', 'Space+drag or scroll'],
      ['Version history', 'Ctrl+Alt+H'],
      ['Keyboard shortcuts', 'Ctrl+/'],
    ],
  },
];

export function ShortcutsDialog() {
  const open = useBoardUi((s) => s.shortcutsOpen);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        useBoardUi.getState().set({ shortcutsOpen: !useBoardUi.getState().shortcutsOpen });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!open) return null;
  return (
    <Modal title="Keyboard shortcuts" width={560} className="jam-shortcuts" onClose={() => useBoardUi.getState().set({ shortcutsOpen: false })}>
      <div className="jam-sc-grid">
        {SECTIONS.map((s) => (
          <section key={s.title} aria-label={s.title}>
            <h3>{s.title}</h3>
            <dl>
              {s.rows.map(([name, keys]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>
                    <kbd>{keys}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
