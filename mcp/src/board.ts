// Board operations for the agent connection. Pure functions on a FacetDoc, so they are easy to test without a server.
// They reuse the board's own helpers (connector routing, sticky colours) so what an agent draws matches what you draw.
import { apply, solid, type BoardShapeType, type FacetDoc, type SceneNode } from '@facet/shared';
import { createConnector, gluedEnd, pickSide, nodeCenter, isAttachable } from '../../web/src/board/engine/connectors';
import { STICKY_COLORS } from '../../web/src/board/ui/logic';

export const SHAPE_TYPES = [
  'square', 'rounded', 'ellipse', 'diamond', 'triangle', 'triangle-down', 'parallelogram', 'parallelogram-left',
  'trapezoid', 'hexagon', 'pentagon', 'octagon', 'star', 'cylinder', 'document', 'chevron', 'arrow-right', 'arrow-left',
  'plus', 'speech',
] as const satisfies readonly BoardShapeType[];

export const STICKY_COLOR_NAMES = STICKY_COLORS.map((c) => c.name.toLowerCase());

const STICKY_SIZE = 240;
const SHAPE_SIZE = { width: 160, height: 100 };
const GAP = 24;
const COLUMNS = 4;
const MAX_ITEMS_PER_CALL = 100;
const MAX_TEXT = 2000;

export class BoardError extends Error {}

/** A colour name from the sticky palette ("yellow", "blue"...) or a hex like "#ffe299". */
export function resolveColor(color: string | undefined): string | undefined {
  if (color === undefined) return undefined;
  const c = color.trim().toLowerCase();
  const named = STICKY_COLORS.find((s) => s.name.toLowerCase() === c);
  if (named) return named.hex;
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  if (/^#[0-9a-f]{3}$/.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  throw new BoardError(`Unknown colour "${color}". Use one of: ${STICKY_COLOR_NAMES.join(', ')}, or a hex like #ffe299.`);
}

function cleanText(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  if (text.length > MAX_TEXT) throw new BoardError(`Text is too long (max ${MAX_TEXT} characters).`);
  return text;
}

function checkCount(n: number, what: string): void {
  if (n === 0) throw new BoardError(`Give at least one ${what}.`);
  if (n > MAX_ITEMS_PER_CALL) throw new BoardError(`Too many ${what}s in one call (max ${MAX_ITEMS_PER_CALL}).`);
}

// ---------- reading ----------

export interface NodeSummary {
  id: string;
  type: string;
  text?: string;
  name?: string;
  /** Top-left corner in page coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  shapeType?: string;
  /** Id of the section this sits in (omitted when it sits directly on the page). */
  section?: string;
  from?: string | null;
  to?: string | null;
  lineType?: string;
}

export interface BoardSummary {
  pages: { id: string; name: string }[];
  page: { id: string; name: string };
  counts: Record<string, number>;
  nodes: NodeSummary[];
}

export function resolvePage(doc: FacetDoc, pageId?: string): SceneNode {
  const pages = doc.getPages();
  if (!pages.length) throw new BoardError('This file has no pages.');
  if (!pageId) return pages[0];
  const page = pages.find((p) => p.id === pageId);
  if (!page) throw new BoardError(`No page with id "${pageId}". Pages: ${pages.map((p) => `${p.id} (${p.name})`).join(', ')}`);
  return page;
}

function pagePos(doc: FacetDoc, n: SceneNode): { x: number; y: number } {
  const p = apply(doc.getWorldMatrix(n.id), { x: 0, y: 0 });
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

/** The nodes on a page that an agent can see and edit: stickies, shapes, connectors and sections. */
export function boardNodes(doc: FacetDoc, pageId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (parentId: string) => {
    for (const n of doc.getChildren(parentId)) {
      if (n.type === 'sticky' || n.type === 'shape' || n.type === 'connector' || n.type === 'section') out.push(n);
      if (n.type === 'section' || n.type === 'group') walk(n.id);
    }
  };
  walk(pageId);
  return out;
}

export function summarize(doc: FacetDoc, pageId?: string): BoardSummary {
  const page = resolvePage(doc, pageId);
  const counts: Record<string, number> = {};
  const nodes = boardNodes(doc, page.id).map((n): NodeSummary => {
    counts[n.type] = (counts[n.type] ?? 0) + 1;
    const { x, y } = pagePos(doc, n);
    const parent = doc.getParent(n.id);
    const s: NodeSummary = { id: n.id, type: n.type, x, y, width: Math.round(n.width), height: Math.round(n.height) };
    if (n.type === 'section') s.name = n.name;
    else if (n.type !== 'connector' || n.characters) s.text = n.characters ?? '';
    const fill = n.fills?.[0];
    if (n.type !== 'connector' && fill && fill.type === 'solid') s.color = fill.color;
    if (n.type === 'shape') s.shapeType = n.shapeType;
    if (parent && parent.type === 'section') s.section = parent.id;
    if (n.type === 'connector') {
      s.from = n.connectorStart?.nodeId ?? null;
      s.to = n.connectorEnd?.nodeId ?? null;
      s.lineType = n.lineType;
    }
    return s;
  });
  return { pages: doc.getPages().map((p) => ({ id: p.id, name: p.name })), page: { id: page.id, name: page.name }, counts, nodes };
}

// ---------- placing new things ----------

/** Lays new items out in a grid below everything already in `parentId`, or starting at the parent's top-left corner. */
class Placer {
  private i = 0;
  private origin: { x: number; y: number };
  constructor(
    doc: FacetDoc,
    private readonly parent: SceneNode,
    private readonly cellW: number,
    private readonly cellH: number,
  ) {
    const kids = doc.getChildren(parent.id).filter((k) => k.type !== 'connector' && k.visible);
    if (!kids.length) {
      this.origin = parent.type === 'page' ? { x: 0, y: 0 } : { x: GAP, y: GAP * 2 };
    } else {
      const minX = Math.min(...kids.map((k) => k.x));
      const maxY = Math.max(...kids.map((k) => k.y + k.height));
      this.origin = { x: minX, y: maxY + GAP * 2 };
    }
  }
  next(): { x: number; y: number } {
    const col = this.i % COLUMNS;
    const row = Math.floor(this.i / COLUMNS);
    this.i++;
    return { x: this.origin.x + col * (this.cellW + GAP), y: this.origin.y + row * (this.cellH + GAP) };
  }
}

/** Where items go: the page, or inside a section (then x/y are measured from the section's top-left corner). */
function resolveParent(doc: FacetDoc, page: SceneNode, sectionId?: string): SceneNode {
  if (!sectionId) return page;
  const s = doc.getNode(sectionId);
  if (!s || s.type !== 'section' || doc.getPageOf(s.id)?.id !== page.id) {
    throw new BoardError(`"${sectionId}" is not a section on this page.`);
  }
  return s;
}

export interface StickyInput { text: string; color?: string; x?: number; y?: number; section?: string }
export interface ShapeInput { text?: string; shapeType?: BoardShapeType; color?: string; x?: number; y?: number; width?: number; height?: number; section?: string }
export interface SectionInput { title: string; x?: number; y?: number; width?: number; height?: number }
export type Side = 'top' | 'right' | 'bottom' | 'left';
export const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];
export interface ConnectorInput {
  from: string;
  to: string;
  label?: string;
  lineType?: 'straight' | 'elbow' | 'curved';
  arrow?: boolean;
  /** Which side of the start / end item the line attaches to. Leave out to pick the sides that face each other. */
  fromSide?: Side;
  toSide?: Side;
}

export function addStickies(doc: FacetDoc, pageId: string | undefined, items: StickyInput[], authorName = 'Agent'): string[] {
  checkCount(items.length, 'sticky note');
  const page = resolvePage(doc, pageId);
  const colors = items.map((it) => resolveColor(it.color));
  items.forEach((it) => cleanText(it.text));
  const placers = new Map<string, Placer>();
  return doc.transact(() =>
    items.map((it, i) => {
      const parent = resolveParent(doc, page, it.section);
      let placer = placers.get(parent.id);
      if (!placer) placers.set(parent.id, (placer = new Placer(doc, parent, STICKY_SIZE, STICKY_SIZE)));
      const auto = it.x === undefined || it.y === undefined ? placer.next() : { x: 0, y: 0 };
      const color = colors[i] ?? STICKY_COLORS[0].hex;
      return doc.createNode({
        type: 'sticky',
        parentId: parent.id,
        characters: it.text,
        authorName,
        fills: [solid(color)],
        x: Math.round(it.x ?? auto.x),
        y: Math.round(it.y ?? auto.y),
        width: STICKY_SIZE,
        height: STICKY_SIZE,
      });
    }),
  );
}

export function addShapes(doc: FacetDoc, pageId: string | undefined, items: ShapeInput[]): string[] {
  checkCount(items.length, 'shape');
  const page = resolvePage(doc, pageId);
  const colors = items.map((it) => resolveColor(it.color));
  items.forEach((it) => cleanText(it.text));
  for (const it of items) {
    if (it.shapeType && !SHAPE_TYPES.includes(it.shapeType as (typeof SHAPE_TYPES)[number])) {
      throw new BoardError(`Unknown shape "${it.shapeType}". Use one of: ${SHAPE_TYPES.join(', ')}.`);
    }
  }
  const placers = new Map<string, Placer>();
  return doc.transact(() =>
    items.map((it, i) => {
      const parent = resolveParent(doc, page, it.section);
      const w = Math.max(8, Math.round(it.width ?? SHAPE_SIZE.width));
      const h = Math.max(8, Math.round(it.height ?? SHAPE_SIZE.height));
      let placer = placers.get(parent.id);
      if (!placer) placers.set(parent.id, (placer = new Placer(doc, parent, SHAPE_SIZE.width, SHAPE_SIZE.height)));
      const auto = it.x === undefined || it.y === undefined ? placer.next() : { x: 0, y: 0 };
      const color = colors[i];
      return doc.createNode({
        type: 'shape',
        parentId: parent.id,
        name: it.shapeType ?? 'square',
        shapeType: it.shapeType ?? 'square',
        characters: it.text ?? '',
        ...(color ? { fills: [solid(color)] } : {}),
        strokeWidth: 4,
        x: Math.round(it.x ?? auto.x),
        y: Math.round(it.y ?? auto.y),
        width: w,
        height: h,
      });
    }),
  );
}

export function addSections(doc: FacetDoc, pageId: string | undefined, items: SectionInput[]): string[] {
  checkCount(items.length, 'section');
  const page = resolvePage(doc, pageId);
  return doc.transact(() =>
    items.map((it) => {
      const existing = doc.getChildren(page.id).filter((n) => n.type === 'section');
      const bottom = existing.length ? Math.max(...existing.map((s) => s.y + s.height)) + GAP * 2 : 0;
      return doc.createNode({
        type: 'section',
        parentId: page.id,
        name: cleanText(it.title) ?? 'Section',
        x: Math.round(it.x ?? 0),
        y: Math.round(it.y ?? bottom),
        width: Math.max(40, Math.round(it.width ?? 640)),
        height: Math.max(40, Math.round(it.height ?? 260)),
      });
    }),
  );
}

export function addConnectors(doc: FacetDoc, pageId: string | undefined, items: ConnectorInput[]): string[] {
  checkCount(items.length, 'connector');
  const page = resolvePage(doc, pageId);
  for (const it of items) {
    for (const id of [it.from, it.to]) {
      const n = doc.getNode(id);
      if (!isAttachable(n) || doc.getPageOf(id)?.id !== page.id) {
        throw new BoardError(`"${id}" is not a sticky note or shape on this page, so a connector cannot attach to it.`);
      }
    }
    if (it.from === it.to) throw new BoardError('A connector needs two different items.');
    cleanText(it.label);
  }
  return doc.transact(() =>
    items.map((it) => {
      const a = doc.getNode(it.from)!;
      const b = doc.getNode(it.to)!;
      const sideA = it.fromSide ?? pickSide(doc, a, nodeCenter(doc, b));
      const sideB = it.toSide ?? pickSide(doc, b, nodeCenter(doc, a));
      return createConnector(doc, page.id, gluedEnd(doc, a.id, sideA), gluedEnd(doc, b.id, sideB), {
        ...(it.lineType ? { lineType: it.lineType } : {}),
        ...(it.label ? { characters: it.label } : {}),
        ...(it.arrow === false ? { arrowEnd: 'none' as const } : {}),
        strokeWidth: 4,
      });
    }),
  );
}

// ---------- changing and removing ----------

export interface NodePatch {
  text?: string;
  color?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  title?: string;
  shapeType?: BoardShapeType;
}

export function updateNode(doc: FacetDoc, id: string, patch: NodePatch): NodeSummaryLite {
  const n = doc.getNode(id);
  if (!n || !['sticky', 'shape', 'section', 'connector'].includes(n.type)) {
    throw new BoardError(`"${id}" is not a sticky note, shape, connector or section.`);
  }
  const color = resolveColor(patch.color);
  const text = cleanText(patch.text);
  const title = cleanText(patch.title);
  const change: Partial<SceneNode> = {};
  if (text !== undefined) {
    if (n.type === 'section') throw new BoardError('Sections have a title, not text. Use "title".');
    change.characters = text;
  }
  if (title !== undefined) {
    if (n.type !== 'section') throw new BoardError('Only sections have a title. Use "text" for the others.');
    change.name = title;
  }
  if (color) {
    if (n.type === 'connector') change.strokes = [solid(color)];
    else change.fills = [solid(color)];
  }
  if (patch.shapeType) {
    if (n.type !== 'shape') throw new BoardError('Only shapes have a shape type.');
    if (!SHAPE_TYPES.includes(patch.shapeType as (typeof SHAPE_TYPES)[number])) throw new BoardError(`Unknown shape "${patch.shapeType}".`);
    change.shapeType = patch.shapeType;
  }
  if (n.type !== 'connector') {
    if (patch.x !== undefined) change.x = Math.round(patch.x);
    if (patch.y !== undefined) change.y = Math.round(patch.y);
    if (patch.width !== undefined) change.width = Math.max(8, Math.round(patch.width));
    if (patch.height !== undefined) change.height = Math.max(8, Math.round(patch.height));
  } else if (patch.x !== undefined || patch.y !== undefined || patch.width !== undefined || patch.height !== undefined) {
    throw new BoardError('Connectors follow the items they are attached to. Move those instead.');
  }
  if (!Object.keys(change).length) throw new BoardError('Nothing to change. Give text, title, color, x, y, width, height or shapeType.');
  doc.transact(() => doc.updateNode(id, change));
  return { id, type: n.type };
}
export interface NodeSummaryLite { id: string; type: string }

export function deleteNodes(doc: FacetDoc, ids: string[]): { deleted: string[] } {
  checkCount(ids.length, 'id');
  for (const id of ids) {
    const n = doc.getNode(id);
    if (!n || !['sticky', 'shape', 'section', 'connector'].includes(n.type)) {
      throw new BoardError(`"${id}" is not a sticky note, shape, connector or section.`);
    }
  }
  const all = new Set<string>();
  for (const id of ids) {
    all.add(id);
    for (const d of doc.getDescendantIds(id)) all.add(d);
  }
  // connectors attached to anything that is going away would be left dangling: remove them too
  for (const n of doc.allNodes()) {
    if (n.type === 'connector' && (all.has(n.connectorStart?.nodeId ?? '') || all.has(n.connectorEnd?.nodeId ?? ''))) all.add(n.id);
  }
  doc.transact(() => doc.deleteNodes([...all]));
  return { deleted: [...all] };
}
