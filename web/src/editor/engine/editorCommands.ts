// Core editor commands (registered into the shared registry) + keyboard and clipboard handling.
import { ROOT_ID, type Point } from '@facet/shared';
import { commandShortcuts, listCommands, matchesShortcut, registerCommands, runCommand, type Command } from '../commands';
import { useEditor, type Tool } from '../state/store';
import {
  alignSelection,
  canEdit,
  deleteSelection,
  distributeSelection,
  duplicateSelection,
  flipSelection,
  frameAt,
  frameSelection,
  groupSelection,
  nudge,
  placeImage,
  reorderSelection,
  selectAll,
  selectChildren,
  selectParent,
  selectSibling,
  selectedTop,
  step,
  toggleLocked,
  toggleVisible,
  ungroupSelection,
  viewportCenter,
  zoomTo,
  zoomToFit,
  zoomToSelection,
} from './actions';
import {
  buildClipboardData,
  centerOffset,
  memoryClipboard,
  pasteClipboardData,
  readFromDataTransfer,
  readSystemClipboard,
  writeSystemClipboard,
  writeToDataTransfer,
  type ClipboardData,
} from './clipboard';
import { nodeBounds, selectionBounds } from './selection';
import { stepZoom, visibleRect } from './viewport';
import { withoutNormalize } from './normalize';
import { rectsIntersect, FRAME_LIKE_TYPES } from '@facet/shared';

const get = () => useEditor.getState();
const hasSel = () => get().selection.length > 0;
const editSel = () => canEdit() && hasSel();

function setTool(tool: Tool) {
  if (get().readOnly && tool !== 'move' && tool !== 'hand') return;
  get().setTool(tool);
}

// ---------------------------------------------------------------- clipboard

/** Where pasted content goes: into the selected frame, else the page. */
function pasteTarget(): string | null {
  const s = get();
  const doc = s.doc;
  if (!doc || !s.pageId) return null;
  if (s.selection.length === 1) {
    const n = doc.getNode(s.selection[0]);
    if (n && FRAME_LIKE_TYPES.has(n.type)) return n.id;
    if (n?.parentId && doc.getNode(n.parentId)?.type !== 'page') return n.parentId;
  }
  return s.pageId;
}

export function pasteData(data: ClipboardData, over = false): void {
  const s = get();
  const doc = s.doc;
  if (!doc || !s.pageId || s.readOnly) return;
  let parentId = pasteTarget() ?? s.pageId;
  let offset: Point = { x: 0, y: 0 };
  const sameSelection = s.selection.length && data.payload.roots.every((r) => s.selection.includes(r));
  if (sameSelection && s.selection.length === 1) {
    // pasting right after copying a frame: put it next to the original, not inside it
    parentId = doc.getNode(s.selection[0])?.parentId ?? s.pageId;
  }
  if (over && s.selection.length) {
    const b = selectionBounds(doc, s.selection);
    const first = doc.getNode(s.selection[0]);
    if (b && first?.parentId) {
      parentId = first.parentId;
      offset = { x: b.x - data.bounds.x, y: b.y - data.bounds.y };
    }
  } else {
    const parentBounds = parentId !== s.pageId ? nodeBounds(doc, parentId) : null;
    const view = visibleRect(s.viewport, s.canvasSize.width, s.canvasSize.height);
    if (parentBounds && !rectsIntersect(parentBounds, data.bounds)) {
      offset = centerOffset(data.bounds, { x: parentBounds.x + parentBounds.width / 2, y: parentBounds.y + parentBounds.height / 2 });
    } else if (!parentBounds && !rectsIntersect(view, data.bounds)) {
      offset = centerOffset(data.bounds, viewportCenter());
    }
  }
  const roots = step(doc, () => pasteClipboardData(doc, data, parentId, offset));
  s.setSelection(roots);
}

async function pasteImages(files: Blob[]): Promise<void> {
  const s = get();
  if (!s.doc || !s.pageId) return;
  const target = pasteTarget();
  const at = target && target !== s.pageId ? (() => {
    const b = nodeBounds(s.doc!, target)!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  })() : viewportCenter();
  for (const f of files) await placeImage(f, at, target).catch((e) => console.error('image paste failed', e));
}

let pendingOver = false;

function copySelection(cut: boolean): boolean {
  const s = get();
  if (!s.doc || !s.selection.length) return false;
  const data = buildClipboardData(s.doc, s.selection);
  if (!data) return false;
  // try a native copy event first (works for menu clicks, keeps custom MIME types)
  let handled = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.preventDefault();
    writeToDataTransfer(e.clipboardData, data);
    handled = true;
  };
  document.addEventListener('copy', onCopy, { once: true, capture: true });
  try {
    document.execCommand('copy');
  } catch {
    /* ignore */
  }
  document.removeEventListener('copy', onCopy, { capture: true });
  if (!handled) void writeSystemClipboard(data);
  if (cut && canEdit()) deleteSelection();
  return true;
}

async function pasteFromMenu(over: boolean): Promise<void> {
  const { data, images } = await readSystemClipboard();
  if (data) pasteData(data, over);
  else if (images.length) await pasteImages(images);
  else {
    const mem = memoryClipboard();
    if (mem) pasteData(mem, over);
  }
}

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

/** Native clipboard events (keyboard Ctrl/Cmd+C/X/V and OS menus). */
export function startClipboardHandlers(): () => void {
  const onCopy = (e: ClipboardEvent) => {
    if (isTyping(e.target) || !e.clipboardData) return;
    const s = get();
    if (!s.doc || !s.selection.length) return;
    const data = buildClipboardData(s.doc, s.selection);
    if (!data) return;
    e.preventDefault();
    writeToDataTransfer(e.clipboardData, data);
    if (e.type === 'cut' && canEdit()) deleteSelection();
  };
  const onPaste = (e: ClipboardEvent) => {
    if (isTyping(e.target) || !e.clipboardData || !canEdit()) return;
    e.preventDefault();
    const over = pendingOver;
    pendingOver = false;
    const data = readFromDataTransfer(e.clipboardData);
    if (data) {
      pasteData(data, over);
      return;
    }
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    if (files.length) {
      void pasteImages(files);
      return;
    }
    const mem = memoryClipboard();
    const text = e.clipboardData.getData('text/plain');
    if (text && !mem) {
      pasteText(text);
      return;
    }
    if (mem) pasteData(mem, over);
  };
  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCopy);
  document.addEventListener('paste', onPaste);
  return () => {
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('cut', onCopy);
    document.removeEventListener('paste', onPaste);
  };
}

/** Pasting plain text creates a text layer. */
function pasteText(text: string): void {
  const s = get();
  const doc = s.doc;
  if (!doc || !s.pageId) return;
  const c = viewportCenter();
  const parentId = frameAt(doc, s.pageId, c) ?? s.pageId;
  const id = step(doc, () =>
    doc.createNode({ type: 'text', parentId, characters: text.slice(0, 20000), name: text.slice(0, 40), x: Math.round(c.x), y: Math.round(c.y), textAutoResize: 'width' }),
  );
  s.setSelection([id]);
}

// ---------------------------------------------------------------- commands

export function undo(): void {
  const doc = get().doc;
  if (!doc || !canEdit()) return;
  withoutNormalize(() => doc.undo());
}

export function redo(): void {
  const doc = get().doc;
  if (!doc || !canEdit()) return;
  withoutNormalize(() => doc.redo());
}

function addPage(): void {
  const doc = get().doc;
  if (!doc || !canEdit()) return;
  const n = doc.getPages().length + 1;
  const id = step(doc, () => doc.createNode({ type: 'page', parentId: ROOT_ID, name: `Page ${n}` }));
  get().setPage(id);
}

function rename(): void {
  const s = get();
  if (!canEdit() || s.selection.length !== 1) return;
  s.set({ renamingId: s.selection[0], leftTab: 'layers' });
}

const tool = (id: string, label: string, t: Tool, shortcut?: string): Command => ({
  id,
  label,
  group: 'view',
  shortcut,
  hidden: true,
  run: () => setTool(t),
});

export function editorCommands(): Command[] {
  return [
    // tools
    tool('tool.move', 'Move', 'move', 'V'),
    tool('tool.scale', 'Scale', 'scale', 'K'),
    tool('tool.hand', 'Hand', 'hand', 'H'),
    tool('tool.frame', 'Frame', 'frame', 'F'),
    { ...tool('tool.frameAlt', 'Frame', 'frame', 'A'), hidden: true },
    tool('tool.rectangle', 'Rectangle', 'rectangle', 'R'),
    tool('tool.ellipse', 'Ellipse', 'ellipse', 'O'),
    tool('tool.line', 'Line', 'line', 'L'),
    tool('tool.arrow', 'Arrow', 'arrow', 'Shift+L'),
    tool('tool.polygon', 'Polygon', 'polygon'),
    tool('tool.star', 'Star', 'star'),
    tool('tool.pen', 'Pen', 'pen', 'P'),
    tool('tool.pencil', 'Pencil', 'pencil', 'Shift+P'),
    tool('tool.text', 'Text', 'text', 'T'),
    { ...tool('tool.image', 'Place image…', 'image', 'Mod+Shift+K'), hidden: false, group: 'file' },

    // edit
    { id: 'edit.undo', label: 'Undo', group: 'edit', shortcut: 'Mod+Z', enabled: () => canEdit() && (get().doc?.undoManager.undoStack.length ?? 0) > 0, run: undo },
    { id: 'edit.redo', label: 'Redo', group: 'edit', shortcut: 'Mod+Shift+Z', altShortcuts: ['Mod+Y'], enabled: () => canEdit() && (get().doc?.undoManager.redoStack.length ?? 0) > 0, run: redo },
    { id: 'edit.copy', label: 'Copy', group: 'edit', shortcut: 'Mod+C', contextMenu: true, enabled: hasSel, run: () => void copySelection(false) },
    { id: 'edit.cut', label: 'Cut', group: 'edit', shortcut: 'Mod+X', contextMenu: true, enabled: editSel, run: () => void copySelection(true) },
    { id: 'edit.paste', label: 'Paste', group: 'edit', shortcut: 'Mod+V', contextMenu: true, enabled: canEdit, run: () => void pasteFromMenu(false) },
    { id: 'edit.pasteOver', label: 'Paste over selection', group: 'edit', shortcut: 'Mod+Shift+V', contextMenu: true, enabled: editSel, run: () => void pasteFromMenu(true) },
    { id: 'edit.duplicate', label: 'Duplicate', group: 'edit', shortcut: 'Mod+D', contextMenu: true, enabled: editSel, run: duplicateSelection },
    { id: 'edit.delete', label: 'Delete', group: 'edit', shortcut: 'Delete', altShortcuts: ['Backspace'], contextMenu: true, enabled: editSel, run: deleteSelection },
    { id: 'edit.selectAll', label: 'Select all', group: 'edit', shortcut: 'Mod+A', run: selectAll },
    { id: 'edit.selectNone', label: 'Select none', group: 'edit', run: () => get().set({ selection: [], focusContainerId: null }) },
    { id: 'edit.selectParent', label: 'Select parent', group: 'edit', shortcut: 'Escape', hidden: true, run: () => {
      const s = get();
      if (s.editingTextId) return;
      if (s.contextMenu) return s.set({ contextMenu: null });
      if (s.tool !== 'move' && s.tool !== 'hand') return s.setTool('move');
      selectParent();
    } },
    { id: 'edit.selectChildren', label: 'Select children', group: 'edit', shortcut: 'Enter', hidden: true, run: () => {
      const s = get();
      const only = s.selection.length === 1 ? s.doc?.getNode(s.selection[0]) : null;
      if (only?.type === 'text' && canEdit()) s.set({ editingTextId: only.id });
      else selectChildren();
    } },
    { id: 'edit.selectNext', label: 'Select next sibling', group: 'edit', shortcut: 'Tab', hidden: true, run: () => selectSibling(1) },
    { id: 'edit.selectPrev', label: 'Select previous sibling', group: 'edit', shortcut: 'Shift+Tab', hidden: true, run: () => selectSibling(-1) },

    // object
    { id: 'object.group', label: 'Group selection', group: 'object', shortcut: 'Mod+G', contextMenu: true, enabled: editSel, run: groupSelection },
    { id: 'object.ungroup', label: 'Ungroup', group: 'object', shortcut: 'Mod+Shift+G', contextMenu: true, enabled: () => canEdit() && selectedTop().some((id) => get().doc?.getNode(id)?.type === 'group'), run: ungroupSelection },
    { id: 'object.frame', label: 'Frame selection', group: 'object', shortcut: 'Mod+Alt+G', contextMenu: true, enabled: editSel, run: frameSelection },
    { id: 'object.flipH', label: 'Flip horizontal', group: 'object', shortcut: 'Shift+H', contextMenu: true, enabled: editSel, run: () => flipSelection('x') },
    { id: 'object.flipV', label: 'Flip vertical', group: 'object', shortcut: 'Shift+V', contextMenu: true, enabled: editSel, run: () => flipSelection('y') },
    { id: 'object.toggleVisible', label: 'Show/Hide', group: 'object', shortcut: 'Mod+Shift+H', contextMenu: true, enabled: editSel, run: () => toggleVisible() },
    { id: 'object.toggleLocked', label: 'Lock/Unlock', group: 'object', shortcut: 'Mod+Shift+L', contextMenu: true, enabled: editSel, run: () => toggleLocked() },
    { id: 'object.rename', label: 'Rename', group: 'object', shortcut: 'Mod+R', contextMenu: true, enabled: () => canEdit() && get().selection.length === 1, run: rename },
    { id: 'object.nudgeLeft', label: 'Nudge left', group: 'object', shortcut: 'ArrowLeft', hidden: true, enabled: editSel, run: () => nudge(-1, 0) },
    { id: 'object.nudgeRight', label: 'Nudge right', group: 'object', shortcut: 'ArrowRight', hidden: true, enabled: editSel, run: () => nudge(1, 0) },
    { id: 'object.nudgeUp', label: 'Nudge up', group: 'object', shortcut: 'ArrowUp', hidden: true, enabled: editSel, run: () => nudge(0, -1) },
    { id: 'object.nudgeDown', label: 'Nudge down', group: 'object', shortcut: 'ArrowDown', hidden: true, enabled: editSel, run: () => nudge(0, 1) },
    { id: 'object.nudgeLeft10', label: 'Nudge left 10', group: 'object', shortcut: 'Shift+ArrowLeft', hidden: true, enabled: editSel, run: () => nudge(-10, 0) },
    { id: 'object.nudgeRight10', label: 'Nudge right 10', group: 'object', shortcut: 'Shift+ArrowRight', hidden: true, enabled: editSel, run: () => nudge(10, 0) },
    { id: 'object.nudgeUp10', label: 'Nudge up 10', group: 'object', shortcut: 'Shift+ArrowUp', hidden: true, enabled: editSel, run: () => nudge(0, -10) },
    { id: 'object.nudgeDown10', label: 'Nudge down 10', group: 'object', shortcut: 'Shift+ArrowDown', hidden: true, enabled: editSel, run: () => nudge(0, 10) },

    // arrange
    { id: 'arrange.forward', label: 'Bring forward', group: 'arrange', shortcut: 'Mod+]', contextMenu: true, enabled: editSel, run: () => reorderSelection('forward') },
    { id: 'arrange.front', label: 'Bring to front', group: 'arrange', shortcut: 'Mod+Shift+]', contextMenu: true, enabled: editSel, run: () => reorderSelection('front') },
    { id: 'arrange.backward', label: 'Send backward', group: 'arrange', shortcut: 'Mod+[', contextMenu: true, enabled: editSel, run: () => reorderSelection('backward') },
    { id: 'arrange.back', label: 'Send to back', group: 'arrange', shortcut: 'Mod+Shift+[', contextMenu: true, enabled: editSel, run: () => reorderSelection('back') },
    { id: 'arrange.alignLeft', label: 'Align left', group: 'arrange', shortcut: 'Alt+A', enabled: editSel, run: () => alignSelection('left') },
    { id: 'arrange.alignHCenter', label: 'Align horizontal centers', group: 'arrange', shortcut: 'Alt+H', enabled: editSel, run: () => alignSelection('hcenter') },
    { id: 'arrange.alignRight', label: 'Align right', group: 'arrange', shortcut: 'Alt+D', enabled: editSel, run: () => alignSelection('right') },
    { id: 'arrange.alignTop', label: 'Align top', group: 'arrange', shortcut: 'Alt+W', enabled: editSel, run: () => alignSelection('top') },
    { id: 'arrange.alignVCenter', label: 'Align vertical centers', group: 'arrange', shortcut: 'Alt+V', enabled: editSel, run: () => alignSelection('vcenter') },
    { id: 'arrange.alignBottom', label: 'Align bottom', group: 'arrange', shortcut: 'Alt+S', enabled: editSel, run: () => alignSelection('bottom') },
    { id: 'arrange.distributeH', label: 'Distribute horizontal spacing', group: 'arrange', shortcut: 'Alt+Shift+H', enabled: () => canEdit() && selectedTop().length > 2, run: () => distributeSelection('x') },
    { id: 'arrange.distributeV', label: 'Distribute vertical spacing', group: 'arrange', shortcut: 'Alt+Shift+V', enabled: () => canEdit() && selectedTop().length > 2, run: () => distributeSelection('y') },

    // view
    { id: 'view.zoomIn', label: 'Zoom in', group: 'view', shortcut: 'Mod+=', altShortcuts: ['='], run: () => zoomTo(stepZoom(get().viewport.zoom, 1)) },
    { id: 'view.zoomOut', label: 'Zoom out', group: 'view', shortcut: 'Mod+-', altShortcuts: ['-'], run: () => zoomTo(stepZoom(get().viewport.zoom, -1)) },
    { id: 'view.zoom100', label: 'Zoom to 100%', group: 'view', shortcut: 'Shift+0', run: () => zoomTo(1) },
    { id: 'view.zoomFit', label: 'Zoom to fit', group: 'view', shortcut: 'Shift+1', run: zoomToFit },
    { id: 'view.zoomSelection', label: 'Zoom to selection', group: 'view', shortcut: 'Shift+2', enabled: hasSel, run: zoomToSelection },
    { id: 'view.pixelGrid', label: 'Pixel grid', group: 'view', shortcut: "Shift+'", run: () => get().set({ showPixelGrid: !get().showPixelGrid }) },
    { id: 'view.snapPixel', label: 'Snap to pixel grid', group: 'view', run: () => get().set({ snapToPixel: !get().snapToPixel }) },
    { id: 'view.snapObjects', label: 'Snap to objects', group: 'view', run: () => get().set({ snapToObjects: !get().snapToObjects }) },
    { id: 'view.rulers', label: 'Rulers', group: 'view', shortcut: 'Shift+R', run: () => get().set({ showRulers: !get().showRulers }) },

    // file
    { id: 'file.addPage', label: 'New page', group: 'file', enabled: canEdit, run: addPage },
  ];
}

/** Commands whose checkmark reflects a store flag (menus show ✓). */
export const TOGGLE_STATE: Record<string, () => boolean> = {
  'view.pixelGrid': () => get().showPixelGrid,
  'view.snapPixel': () => get().snapToPixel,
  'view.snapObjects': () => get().snapToObjects,
  'view.rulers': () => get().showRulers,
};

/** Global shortcut handler driven by the registry. Skips while typing in inputs. */
export function startKeyboard(isBusy: () => boolean): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || isTyping(e.target)) return;
    if (isBusy() && (e.key === 'Escape' || e.key === 'Enter')) return;
    const mod = e.ctrlKey || e.metaKey;
    const el = e.target as HTMLElement | null;
    const onBody = !el || el === document.body || !!el.closest?.('.ed-canvas, .ed-shortcut-zone');
    // keep keyboard navigation working on focused controls (buttons, menus, tabs)
    if (!onBody && !mod && ['Enter', ' ', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    if (el?.closest?.('[role="menu"], [role="dialog"]')) return;
    // let the browser fire native copy/cut/paste events (handled in startClipboardHandlers)
    if (mod && !e.altKey && ['c', 'x', 'v'].includes(e.key.toLowerCase())) {
      pendingOver = e.shiftKey && e.key.toLowerCase() === 'v';
      if (e.shiftKey && e.key.toLowerCase() === 'v' && !navigator.clipboard) e.preventDefault();
      return;
    }
    for (const cmd of listCommands()) {
      if (!commandShortcuts(cmd).some((sc) => matchesShortcut(e, sc))) continue;
      if (runCommand(cmd.id)) {
        e.preventDefault();
        return;
      }
      // a matching but disabled command still swallows browser defaults like Mod+D / Mod+R / Mod+G
      if (mod || cmd.shortcut === 'Tab' || cmd.shortcut === 'Shift+Tab') e.preventDefault();
      return;
    }
    // block browser zoom/save shortcuts inside the editor
    if (mod && ['s', 'p', '=', '-', '0'].includes(e.key.toLowerCase())) e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

export function registerEditorCommands(): () => void {
  return registerCommands(editorCommands());
}
