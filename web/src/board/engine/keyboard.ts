// FigJam keyboard shortcuts for the board: tools, delete, undo/redo, duplicate, select all, nudge.
import { editor, type Tool } from '../../editor/state/store';
import { deleteSelection, nudge, selectAll, selectedTop } from '../../editor/engine/actions';
import { withoutNormalize } from '../../editor/engine/normalize';
import { cancelShapePicker } from './actions';
import { duplicateBoard } from './clipboard';

function typing(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

function pickTool(tool: Tool, shape?: 'square' | 'ellipse'): void {
  const s = editor.get();
  if (s.readOnly && tool !== 'move' && tool !== 'hand' && tool !== 'comment') return;
  s.set({ tool, toolLocked: false, shapePicker: null, ...(shape ? { boardShapeType: shape } : {}) });
}

/** Installs the shortcuts on window. Returns a stop function. `isBusy` lets the canvas hold Esc/Enter. */
export function startBoardKeyboard(isBusy: () => boolean = () => false): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || typing(e.target)) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest?.('[role="menu"], [role="dialog"]')) return;
    const s = editor.get();
    const doc = s.doc;
    if (!doc) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();

    if (e.key === 'Escape') {
      if (s.shapePicker) {
        cancelShapePicker();
        e.preventDefault();
        return;
      }
      if (isBusy()) return;
      if (s.tool !== 'move') pickTool('move');
      else if (s.selection.length) s.set({ selection: [] });
      return;
    }
    if (mod) {
      if (e.altKey) return;
      if (k === 'z') {
        e.preventDefault();
        if (s.readOnly) return;
        withoutNormalize(() => (e.shiftKey ? doc.redo() : doc.undo()));
      } else if (k === 'y') {
        e.preventDefault();
        if (!s.readOnly) withoutNormalize(() => doc.redo());
      } else if (k === 'd') {
        e.preventDefault();
        const ids = selectedTop();
        if (!s.readOnly && ids.length) s.setSelection(duplicateBoard(doc, ids));
      } else if (k === 'a') {
        e.preventDefault();
        selectAll();
      } else if (['s', 'p'].includes(k)) e.preventDefault();
      return;
    }
    if (e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!s.readOnly && s.selection.length) {
        e.preventDefault();
        deleteSelection();
      }
      return;
    }
    if (e.key === 'Enter') {
      if (isBusy() || s.readOnly || s.selection.length !== 1) return;
      const n = doc.getNode(s.selection[0]);
      if (n && ['shape', 'sticky', 'connector', 'section', 'text'].includes(n.type)) {
        e.preventDefault();
        s.set({ editingTextId: n.id });
      }
      return;
    }
    if (e.key.startsWith('Arrow')) {
      if (s.readOnly || !s.selection.length) return;
      e.preventDefault();
      const d = e.shiftKey ? 10 : 1;
      nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0);
      return;
    }
    if (e.shiftKey && k === 's') return pickTool('section');
    if (e.shiftKey) return;
    switch (k) {
      case 'v':
        return pickTool('move');
      case 'h':
        return pickTool('hand');
      case 's':
        return pickTool('sticky');
      case 'r':
        return pickTool('shape', 'square');
      case 'o':
        return pickTool('shape', 'ellipse');
      case 'x':
        return pickTool('connector');
      case 't':
        return pickTool('text');
      case 'm':
        return pickTool('marker');
      case 'c':
        return pickTool('comment');
    }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
