// Copy / paste / duplicate for boards. Reuses the design clipboard payload, and keeps connector glue:
// a pasted connector stays glued to the pasted copies of its shapes; ends whose shape was not copied
// become free ends at their old (shifted) position.
import { multiply, translate, type ConnectorEnd, type FacetDoc, type Point, type SceneNode } from '@facet/shared';
import { transformFromWorld } from '../../editor/engine/transform';
import {
  buildClipboardData,
  memoryClipboard,
  readFromDataTransfer,
  writeToDataTransfer,
  type ClipboardData,
} from '../../editor/engine/clipboard';
import { editor } from '../../editor/state/store';
import { deleteSelection } from '../../editor/engine/actions';
import { reconcileConnectors } from './connectors';

/** Inserts clipboard data under `parentId` shifted by `offset` (page space). Returns new root ids. */
export function pasteBoardData(doc: FacetDoc, data: ClipboardData, parentId: string, offset: Point = { x: 0, y: 0 }): string[] {
  return doc.transact(() => {
    const parentWorld = doc.getWorldMatrix(parentId);
    const shift = translate(offset.x, offset.y);
    const { roots, idMap } = doc.insertSubtrees(data.payload, parentId, null, (copy: SceneNode, original: SceneNode, isRoot) => {
      if (!isRoot) return copy;
      const w = data.world[original.id] ?? [1, 0, 0, 1, original.x, original.y];
      const t = transformFromWorld(multiply(shift, w), parentWorld, copy.width, copy.height, copy.flipY && !copy.flipX);
      return { ...copy, ...t };
    });
    const remap = (e: ConnectorEnd | undefined): ConnectorEnd | undefined => {
      if (!e) return e;
      const mapped = e.nodeId ? idMap.get(e.nodeId) : undefined;
      if (mapped) return { ...e, nodeId: mapped, x: e.x + offset.x, y: e.y + offset.y };
      return { nodeId: null, side: 'auto', x: e.x + offset.x, y: e.y + offset.y };
    };
    for (const newId of idMap.values()) {
      const n = doc.getNode(newId);
      if (n?.type !== 'connector') continue;
      doc.updateNode(newId, { connectorStart: remap(n.connectorStart), connectorEnd: remap(n.connectorEnd) });
    }
    reconcileConnectors(doc);
    return roots;
  });
}

/** Duplicates `ids` with glue between the copies. Returns the new root ids. */
export function duplicateBoard(doc: FacetDoc, ids: readonly string[], offset: Point = { x: 24, y: 24 }): string[] {
  const data = buildClipboardData(doc, ids);
  if (!data) return [];
  const parent = doc.getNode(data.payload.roots[0])?.parentId ?? editor.get().pageId;
  if (!parent) return [];
  doc.stopCapturing();
  const roots = pasteBoardData(doc, data, doc.getNode(parent)?.type === 'section' ? editor.get().pageId ?? parent : parent, offset);
  doc.stopCapturing();
  return roots;
}

let pastes = 0;
let lastData: ClipboardData | null = null;

export function pasteBoard(data: ClipboardData): void {
  const s = editor.get();
  const doc = s.doc;
  if (!doc || !s.pageId || s.readOnly) return;
  if (data !== lastData) {
    lastData = data;
    pastes = 0;
  }
  pastes++;
  const off = { x: 24 * pastes, y: 24 * pastes };
  doc.stopCapturing();
  const roots = pasteBoardData(doc, data, s.pageId, off);
  doc.stopCapturing();
  s.setSelection(roots);
}

function typing(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

/** Native copy / cut / paste events for the board. */
export function startBoardClipboard(): () => void {
  const onCopy = (e: ClipboardEvent) => {
    if (typing(e.target) || !e.clipboardData) return;
    const s = editor.get();
    if (!s.doc || !s.selection.length) return;
    const data = buildClipboardData(s.doc, s.selection);
    if (!data) return;
    e.preventDefault();
    writeToDataTransfer(e.clipboardData, data);
    if (e.type === 'cut' && !s.readOnly) deleteSelection();
  };
  const onPaste = (e: ClipboardEvent) => {
    if (typing(e.target) || !e.clipboardData || editor.get().readOnly) return;
    e.preventDefault();
    const data = readFromDataTransfer(e.clipboardData) ?? memoryClipboard();
    if (data) pasteBoard(data);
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
