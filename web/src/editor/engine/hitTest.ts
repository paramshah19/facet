// Hit testing in page coordinates. Public module (docs/ARCHITECTURE.md): `hitTest`.
import {
  FRAME_LIKE_TYPES,
  apply,
  invert,
  localMatrix,
  multiply,
  IDENTITY,
  type FacetDoc,
  type Matrix,
  type Point,
  type SceneNode,
} from '@facet/shared';
import { flattenPath } from './pathData';
import { polygonPoints, vectorCommands, isOpenShape } from './shapes';
import { resolveClickTarget } from './selection';
import { hitBoardBody } from '../../board/engine/shapeGeometry';
import { hitConnector } from '../../board/engine/connectors';
import { hitSectionEdge } from '../../board/engine/sections';

export interface HitOptions {
  /** Extra tolerance in page units for thin shapes (lines, strokes). Default 3. */
  tolerance?: number;
  /** Return the deepest hit node instead of applying the click-selection rules. */
  deep?: boolean;
  /** Include locked nodes (default false: locked nodes are click-through). */
  includeLocked?: boolean;
  /** Ids (and their subtrees) to ignore, e.g. nodes being dragged. */
  ignore?: ReadonlySet<string>;
  /** Current selection; siblings of selected nodes become directly selectable. */
  selection?: readonly string[];
  /** Container the user entered by double-click. */
  focusId?: string | null;
}

export function pointInPolygon(p: Point, pts: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || 1e-12) + a.x) inside = !inside;
  }
  return inside;
}

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function distToPolyline(p: Point, pts: Point[], closed: boolean): number {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, distToSegment(p, pts[i - 1], pts[i]));
  if (closed && pts.length > 2) d = Math.min(d, distToSegment(p, pts[pts.length - 1], pts[0]));
  return d;
}

const hasVisible = (paints: SceneNode['fills']) => paints.some((f) => f.visible !== false && f.opacity > 0);

/** Does local point `p` hit the node's own geometry (not its children)? */
export function hitShape(n: SceneNode, p: Point, tol: number): boolean {
  const w = n.width;
  const h = n.height;
  const fills = hasVisible(n.fills);
  const strokes = hasVisible(n.strokes) && n.strokeWidth > 0;
  const band = tol + (strokes ? n.strokeWidth / 2 : 0);
  const inBox = (m: number) => p.x >= -m && p.y >= -m && p.x <= w + m && p.y <= h + m;
  switch (n.type) {
    case 'line':
      return distToSegment(p, { x: 0, y: 0 }, { x: w, y: 0 }) <= Math.max(band, tol + 2);
    case 'ellipse': {
      const rx = Math.abs(w / 2);
      const ry = Math.abs(h / 2);
      const nx = (p.x - w / 2) / Math.max(rx, 1e-6);
      const ny = (p.y - h / 2) / Math.max(ry, 1e-6);
      const r = Math.sqrt(nx * nx + ny * ny);
      if (fills || !strokes) return r <= 1 + band / Math.max(Math.min(rx, ry), 1e-6);
      return Math.abs(r - 1) * Math.min(rx, ry) <= band;
    }
    case 'polygon':
    case 'star': {
      const pts = polygonPoints(n);
      if (fills || !strokes) return pointInPolygon(p, pts) || distToPolyline(p, pts, true) <= band;
      return distToPolyline(p, pts, true) <= band;
    }
    case 'vector': {
      const polys = flattenPath(vectorCommands(n));
      const open = isOpenShape(n);
      for (const poly of polys) {
        if ((fills && !open) || (fills && poly.closed)) {
          if (pointInPolygon(p, poly.points)) return true;
        }
        if (distToPolyline(p, poly.points, poly.closed) <= Math.max(band, tol + 1)) return true;
      }
      return false;
    }
    case 'rectangle':
      if (fills || !strokes) return inBox(Math.min(tol, 1));
      return inBox(band) && !(p.x > band && p.y > band && p.x < w - band && p.y < h - band);
    case 'text':
      return inBox(Math.min(tol, 2));
    case 'shape':
    case 'sticky':
      return hitBoardBody(n, p, Math.min(tol, 2));
    case 'section':
      return hitSectionEdge(n, p, tol);
    default:
      return inBox(0);
  }
}

/**
 * Front-most hit path at the deepest level: [topLevelId, …, deepestId]. Groups are hit only
 * through their children; frames are hit by their box. Clipping frames hide outside children.
 */
export function hitChain(doc: FacetDoc, parentId: string, point: Point, opts: HitOptions = {}, parentWorld: Matrix = IDENTITY): string[] | null {
  const tol = opts.tolerance ?? 3;
  const kids = doc.getChildIds(parentId);
  for (let i = kids.length - 1; i >= 0; i--) {
    const n = doc.getNode(kids[i]);
    if (!n || !n.visible || opts.ignore?.has(n.id)) continue;
    if (n.locked && !opts.includeLocked) continue;
    const world = multiply(parentWorld, localMatrix(n));
    const local = apply(invert(world), point);
    if (n.type === 'connector') {
      if (hitConnector(doc, n, point, tol)) return [n.id];
      continue;
    }
    if (n.type === 'section') {
      // sections are picked by their tab/border; children inside are directly selectable
      if (!n.contentsHidden) {
        const sub = hitChain(doc, n.id, point, opts, world);
        if (sub) return sub;
      }
      if (hitSectionEdge(n, local, tol)) return [n.id];
      continue;
    }
    const isFrame = FRAME_LIKE_TYPES.has(n.type);
    const inBox = local.x >= 0 && local.y >= 0 && local.x <= n.width && local.y <= n.height;
    if (n.type === 'group' || isFrame) {
      if (!(isFrame && n.clipContent && !inBox)) {
        const sub = hitChain(doc, n.id, point, opts, world);
        if (sub) return [n.id, ...sub];
      }
      if (isFrame && inBox) return [n.id];
      continue;
    }
    if (hitShape(n, local, tol)) return [n.id];
  }
  return null;
}

/** Node under `point` (page coords) following click-selection rules, or the deepest with `deep`. */
export function hitTest(doc: FacetDoc, pageId: string, point: Point, opts: HitOptions = {}): string | null {
  const chain = hitChain(doc, pageId, point, opts);
  if (!chain) return null;
  if (opts.deep) return chain[chain.length - 1];
  return resolveClickTarget(doc, chain, { selection: opts.selection ?? [], focusId: opts.focusId ?? null });
}
