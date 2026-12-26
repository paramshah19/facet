// Board editing actions: create shapes/stickies/sections, connected shapes, clipboard glue.
// Each action is one undo step unless noted.
import { apply, invert, type BoardShapeType, type FacetDoc, type Point, type Rect, type SceneNode } from '@facet/shared';
import { editor } from '../../editor/state/store';
import { reparentKeepWorld } from '../../editor/engine/transform';
import { shapeLabel } from './shapeGeometry';
import { connectorGeometry, gluedEnd, reconcileConnector, type Side } from './connectors';
import { nodesInsideSection, sectionAt } from './sections';

/** Stroke weight of new shapes and connectors (FigJam strokes read ~3px at its default zoom). */
export const BOARD_STROKE = 4;
export const DEFAULT_SHAPE_SIZE = { width: 160, height: 100 };
export const DEFAULT_STICKY_SIZE = 240;

let authorName = '';
/** Name stamped on new sticky notes (set from the signed-in user by BoardCanvas). */
export function setAuthorName(name: string): void {
  authorName = name;
}
export function getAuthorName(): string {
  return authorName;
}

/** Ends the current undo step, runs `fn` as one transaction, and ends it again. */
function step<T>(doc: FacetDoc, fn: () => T): T {
  doc.stopCapturing();
  const r = doc.transact(fn);
  doc.stopCapturing();
  return r;
}

/** Parent for new content dropped at page point `p`: a section under it, else the page. */
export function parentFor(doc: FacetDoc, pageId: string, p: Point): string {
  return sectionAt(doc, pageId, p) ?? pageId;
}

function toLocal(doc: FacetDoc, parentId: string, p: Point): Point {
  return apply(invert(doc.getWorldMatrix(parentId)), p);
}

export function createShape(doc: FacetDoc, pageId: string, rect: Rect, shapeType: BoardShapeType, parentId?: string): string {
  const parent = parentId ?? parentFor(doc, pageId, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  const l = toLocal(doc, parent, rect);
  return doc.createNode({
    type: 'shape',
    parentId: parent,
    name: shapeLabel(shapeType),
    shapeType,
    strokeWidth: BOARD_STROKE,
    x: Math.round(l.x),
    y: Math.round(l.y),
    width: Math.max(8, Math.round(rect.width)),
    height: Math.max(8, Math.round(rect.height)),
  });
}

export function createSticky(doc: FacetDoc, pageId: string, center: Point): string {
  const parent = parentFor(doc, pageId, center);
  const l = toLocal(doc, parent, center);
  return doc.createNode({
    type: 'sticky',
    parentId: parent,
    authorName,
    x: Math.round(l.x - DEFAULT_STICKY_SIZE / 2),
    y: Math.round(l.y - DEFAULT_STICKY_SIZE / 2),
    width: DEFAULT_STICKY_SIZE,
    height: DEFAULT_STICKY_SIZE,
  });
}

/** Creates a section and adopts page-level nodes fully inside it. */
export function createSection(doc: FacetDoc, pageId: string, rect: Rect): string {
  return doc.transact(() => {
    const count = doc.getChildren(pageId).filter((n) => n.type === 'section').length;
    const id = doc.createNode({
      type: 'section',
      parentId: pageId,
      name: `Section ${count + 1}`,
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.max(40, Math.round(rect.width)),
      height: Math.max(40, Math.round(rect.height)),
    });
    for (const k of nodesInsideSection(doc, id)) reparentKeepWorld(doc, k, id, null);
    return id;
  });
}

/** Where a shape dropped at the free end of a connector goes: its facing side touches the end point. */
export function placeConnectedShape(doc: FacetDoc, connectorId: string, size = DEFAULT_SHAPE_SIZE): { rect: Rect; side: Side } | null {
  const c = doc.getNode(connectorId);
  if (!c || c.type !== 'connector') return null;
  const g = connectorGeometry(doc, c);
  const pts = g.polyline;
  const a = pts[pts.length - 2] ?? pts[0];
  const b = pts[pts.length - 1];
  const tx = b.x - a.x;
  const ty = b.y - a.y;
  const p = g.end.point;
  let side: Side;
  if (Math.abs(tx) >= Math.abs(ty)) side = tx >= 0 ? 'left' : 'right';
  else side = ty >= 0 ? 'top' : 'bottom';
  const { width: w, height: h } = size;
  const rect: Rect =
    side === 'left' ? { x: p.x, y: p.y - h / 2, width: w, height: h }
    : side === 'right' ? { x: p.x - w, y: p.y - h / 2, width: w, height: h }
    : side === 'top' ? { x: p.x - w / 2, y: p.y, width: w, height: h }
    : { x: p.x - w / 2, y: p.y - h, width: w, height: h };
  return { rect, side };
}

/**
 * Creates `shapeType` at the free end of connector `connectorId` (its facing side meets the end
 * point), glues the connector to it, selects it, starts text editing and closes the shape picker.
 * Returns the new shape id, or null when the connector does not exist.
 */
export function createConnectedShape(connectorId: string, shapeType: BoardShapeType): string | null {
  const s = editor.get();
  const doc = s.doc;
  if (!doc || !s.pageId || s.readOnly) return null;
  const placed = placeConnectedShape(doc, connectorId);
  if (!placed) return null;
  const pageId = s.pageId;
  const id = step(doc, () => {
    const sid = createShape(doc, pageId, placed.rect, shapeType);
    const c = doc.getNode(connectorId)!;
    doc.updateNode(connectorId, { connectorEnd: gluedEnd(doc, sid, placed.side) });
    reconcileConnector(doc, connectorId);
    void c;
    return sid;
  });
  s.set({ selection: [id], hoverId: null, editingTextId: id, shapePicker: null, boardShapeType: shapeType, tool: 'move', toolLocked: false });
  return id;
}

/** Cancels the shape picker and keeps the free connector. */
export function cancelShapePicker(): void {
  if (editor.get().shapePicker) editor.get().set({ shapePicker: null });
}
