// Connector geometry and live following. Pure except `startConnectorSync` / `reconcileConnectors`,
// which write to the doc. Connectors always live directly under the page, so their own x/y/width/
// height are page coordinates of the path bounds (used by hit testing, culling and marquee).
import { apply, invert, type ConnectorEnd, type FacetDoc, type Matrix, type Point, type Rect, type SceneNode } from '@facet/shared';

export type Side = 'top' | 'right' | 'bottom' | 'left';
export const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

/** Distance a connector keeps leaving/entering a side before it may turn. */
export const STUB = 20;
/** Drawn line stops this far from a glued side (the arrow tip floats just off the shape). */
export const GLUE_GAP = 5;

export interface ResolvedEnd {
  point: Point;
  /** Outward unit direction: away from the glued side, or axis-aligned toward the other end when free. */
  dir: Point;
  nodeId: string | null;
  side: Side | null;
}

export interface ConnectorGeometry {
  start: ResolvedEnd;
  end: ResolvedEnd;
  lineType: 'straight' | 'elbow' | 'curved';
  /** Corner points (straight/elbow) or [p0, c1, c2, p3] (curved). */
  anchors: Point[];
  /** Flattened path, used for hit testing, bounds, label placement. */
  polyline: Point[];
  bounds: Rect;
}

export const isAttachable = (n: SceneNode | undefined): n is SceneNode => !!n && (n.type === 'shape' || n.type === 'sticky') && n.visible;

const LOCAL_SIDE: Record<Side, { p: (w: number, h: number) => Point; n: Point }> = {
  top: { p: (w) => ({ x: w / 2, y: 0 }), n: { x: 0, y: -1 } },
  right: { p: (w, h) => ({ x: w, y: h / 2 }), n: { x: 1, y: 0 } },
  bottom: { p: (w, h) => ({ x: w / 2, y: h }), n: { x: 0, y: 1 } },
  left: { p: (_w, h) => ({ x: 0, y: h / 2 }), n: { x: -1, y: 0 } },
};

function snapAxis(v: Point): Point {
  return Math.abs(v.x) >= Math.abs(v.y) ? { x: Math.sign(v.x) || 1, y: 0 } : { x: 0, y: Math.sign(v.y) || 1 };
}

/** World point + outward normal (axis snapped) of a node side. */
export function sidePoint(doc: FacetDoc, node: SceneNode, side: Side): { point: Point; dir: Point } {
  const W = doc.getWorldMatrix(node.id);
  const ls = LOCAL_SIDE[side];
  const point = apply(W, ls.p(node.width, node.height));
  const dir = snapAxis({ x: W[0] * ls.n.x + W[2] * ls.n.y, y: W[1] * ls.n.x + W[3] * ls.n.y });
  return { point, dir };
}

export function nodeCenter(doc: FacetDoc, node: SceneNode): Point {
  return apply(doc.getWorldMatrix(node.id), { x: node.width / 2, y: node.height / 2 });
}

/** The side of `node` that faces world point `ref`. */
export function pickSide(doc: FacetDoc, node: SceneNode, ref: Point): Side {
  const W: Matrix = doc.getWorldMatrix(node.id);
  const l = apply(invert(W), ref);
  const nx = (l.x - node.width / 2) / Math.max(node.width / 2, 1e-6);
  const ny = (l.y - node.height / 2) / Math.max(node.height / 2, 1e-6);
  if (Math.abs(nx) >= Math.abs(ny)) return nx >= 0 ? 'right' : 'left';
  return ny >= 0 ? 'bottom' : 'top';
}

/** Side midpoint nearest to world point `p` and its distance in world units. */
export function nearestSide(doc: FacetDoc, node: SceneNode, p: Point): { side: Side; dist: number } {
  let best: { side: Side; dist: number } = { side: 'right', dist: Infinity };
  for (const side of SIDES) {
    const sp = sidePoint(doc, node, side).point;
    const d = Math.hypot(sp.x - p.x, sp.y - p.y);
    if (d < best.dist) best = { side, dist: d };
  }
  return best;
}

function attachedNode(doc: FacetDoc, e: ConnectorEnd | undefined): SceneNode | undefined {
  if (!e?.nodeId) return undefined;
  const n = doc.getNode(e.nodeId);
  return n && (n.type === 'shape' || n.type === 'sticky') ? n : undefined;
}

/** Resolves both ends of a connector to page coordinates and directions. */
export function resolveEnds(doc: FacetDoc, c: SceneNode): { start: ResolvedEnd; end: ResolvedEnd } {
  const s = c.connectorStart ?? { nodeId: null, side: 'auto', x: 0, y: 0 };
  const e = c.connectorEnd ?? { nodeId: null, side: 'auto', x: 100, y: 0 };
  const sn = attachedNode(doc, s);
  const en = attachedNode(doc, e);
  // reference point for 'auto': the other end's explicit point or its node center
  const refFor = (own: ConnectorEnd, other: ConnectorEnd, otherNode?: SceneNode): Point => {
    if (otherNode) {
      if (other.side !== 'auto') return sidePoint(doc, otherNode, other.side).point;
      return nodeCenter(doc, otherNode);
    }
    return { x: other.x, y: other.y };
  };
  const resolve = (end: ConnectorEnd, node: SceneNode | undefined, ref: Point): ResolvedEnd => {
    if (!node) return { point: { x: end.x, y: end.y }, dir: { x: 0, y: 0 }, nodeId: null, side: null };
    const side: Side = end.side === 'auto' ? pickSide(doc, node, ref) : end.side;
    const sp = sidePoint(doc, node, side);
    return { point: sp.point, dir: sp.dir, nodeId: node.id, side };
  };
  const start = resolve(s, sn, refFor(s, e, en));
  const end = resolve(e, en, refFor(e, s, sn));
  // free ends head toward the other end along the dominant axis
  const dx = end.point.x - start.point.x;
  const dy = end.point.y - start.point.y;
  const axis = snapAxis({ x: dx, y: dy });
  if (!start.nodeId) start.dir = end.nodeId ? { x: -end.dir.x, y: -end.dir.y } : axis;
  if (!end.nodeId) end.dir = start.nodeId ? { x: -start.dir.x, y: -start.dir.y } : { x: -axis.x, y: -axis.y };
  return { start, end };
}

// ------------------------------------------------------------------ routing

function dedupe(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6) continue;
    out.push(p);
  }
  // drop collinear middle points
  const res: Point[] = [];
  for (const p of out) {
    while (res.length >= 2) {
      const a = res[res.length - 2];
      const b = res[res.length - 1];
      const cross = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
      if (Math.abs(cross) < 1e-6) res.pop();
      else break;
    }
    res.push(p);
  }
  return res;
}

/** Orthogonal route for a horizontal start direction `d0`. */
function elbowH(p0: Point, d0: Point, p1: Point, d1: Point): Point[] {
  if (d1.x !== 0) {
    // both horizontal
    if (d1.x === -d0.x) {
      const ahead = (p1.x - p0.x) * d0.x;
      if (ahead >= 2 * 8) {
        const mx = (p0.x + p1.x) / 2;
        return [p0, { x: mx, y: p0.y }, { x: mx, y: p1.y }, p1];
      }
      const x0 = p0.x + d0.x * STUB;
      const x1 = p1.x + d1.x * STUB;
      const ym = Math.abs(p0.y - p1.y) < 1 ? p0.y - 60 : (p0.y + p1.y) / 2;
      return [p0, { x: x0, y: p0.y }, { x: x0, y: ym }, { x: x1, y: ym }, { x: x1, y: p1.y }, p1];
    }
    const x = (d0.x > 0 ? Math.max(p0.x, p1.x) : Math.min(p0.x, p1.x)) + d0.x * STUB;
    return [p0, { x, y: p0.y }, { x, y: p1.y }, p1];
  }
  // start horizontal, end vertical
  const c = { x: p1.x, y: p0.y };
  if ((c.x - p0.x) * d0.x > 0 && (p1.y - c.y) * d1.y < 0) return [p0, c, p1];
  const s0 = { x: p0.x + d0.x * STUB, y: p0.y };
  const s1 = { x: p1.x, y: p1.y + d1.y * STUB };
  return [p0, s0, { x: s0.x, y: s1.y }, s1, p1];
}

const swap = (p: Point): Point => ({ x: p.y, y: p.x });

export function routeElbow(p0: Point, d0: Point, p1: Point, d1: Point): Point[] {
  const pts = d0.x !== 0 ? elbowH(p0, d0, p1, d1) : elbowH(swap(p0), swap(d0), swap(p1), swap(d1)).map(swap);
  return dedupe(pts);
}

export function bezierAt(b: Point[], t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * b[0].x + 3 * u * u * t * b[1].x + 3 * u * t * t * b[2].x + t * t * t * b[3].x,
    y: u * u * u * b[0].y + 3 * u * u * t * b[1].y + 3 * u * t * t * b[2].y + t * t * t * b[3].y,
  };
}

export function curveControls(p0: Point, d0: Point, p1: Point, d1: Point): Point[] {
  const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const k = Math.max(30, dist * 0.4);
  return [p0, { x: p0.x + d0.x * k, y: p0.y + d0.y * k }, { x: p1.x + d1.x * k, y: p1.y + d1.y * k }, p1];
}

export function boundsOf(pts: Point[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  if (!pts.length) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Pure path computation from two resolved ends. */
export function routeConnector(start: ResolvedEnd, end: ResolvedEnd, lineType: 'straight' | 'elbow' | 'curved'): ConnectorGeometry {
  let anchors: Point[];
  let polyline: Point[];
  if (lineType === 'elbow') {
    anchors = routeElbow(start.point, start.dir, end.point, end.dir);
    polyline = anchors;
  } else if (lineType === 'curved') {
    anchors = curveControls(start.point, start.dir, end.point, end.dir);
    polyline = [];
    for (let i = 0; i <= 32; i++) polyline.push(bezierAt(anchors, i / 32));
  } else {
    anchors = [start.point, end.point];
    polyline = anchors;
  }
  return { start, end, lineType, anchors, polyline, bounds: boundsOf(polyline) };
}

export function connectorGeometry(doc: FacetDoc, c: SceneNode): ConnectorGeometry {
  const { start, end } = resolveEnds(doc, c);
  return routeConnector(start, end, c.lineType ?? 'straight');
}

export function polylineLength(pts: Point[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return l;
}

/** Point and tangent at fraction t (0..1) of the path length. */
export function pointAtFraction(pts: Point[], t: number): { point: Point; tangent: Point } {
  const total = polylineLength(pts);
  let target = Math.max(0, Math.min(1, t)) * total;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (target <= seg || i === pts.length - 1) {
      const f = seg ? Math.min(1, target / seg) : 0;
      return {
        point: { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f },
        tangent: seg ? { x: (pts[i].x - pts[i - 1].x) / seg, y: (pts[i].y - pts[i - 1].y) / seg } : { x: 1, y: 0 },
      };
    }
    target -= seg;
  }
  return { point: pts[0] ?? { x: 0, y: 0 }, tangent: { x: 1, y: 0 } };
}

/** Fraction (0..1) of the path nearest to `p`. */
export function fractionNearest(pts: Point[], p: Point): number {
  const total = polylineLength(pts) || 1;
  let acc = 0;
  let best = { d: Infinity, t: 0 };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const seg = Math.sqrt(l2);
    const f = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const d = Math.hypot(p.x - (a.x + f * dx), p.y - (a.y + f * dy));
    if (d < best.d) best = { d, t: (acc + f * seg) / total };
    acc += seg;
  }
  return best.t;
}

export function distToPolyline(pts: Point[], p: Point): number {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const f = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    d = Math.min(d, Math.hypot(p.x - (a.x + f * dx), p.y - (a.y + f * dy)));
  }
  return d;
}

export function hitConnector(doc: FacetDoc, c: SceneNode, p: Point, tol: number): boolean {
  const g = connectorGeometry(doc, c);
  return distToPolyline(g.polyline, p) <= tol + Math.max(c.strokeWidth, 1) / 2;
}

/** True when an end's node is hidden (itself or inside a section whose contents are hidden). */
export function connectorHidden(doc: FacetDoc, c: SceneNode): boolean {
  for (const e of [c.connectorStart, c.connectorEnd]) {
    if (!e?.nodeId) continue;
    const n = doc.getNode(e.nodeId);
    if (!n) continue;
    if (!n.visible) return true;
    if (doc.getAncestors(n.id).some((a) => a.type === 'section' && a.contentsHidden)) return true;
  }
  return false;
}

// ------------------------------------------------------------------ live following

const r2 = (v: number) => Math.round(v * 100) / 100;

function sameEnd(a: ConnectorEnd | undefined, b: ConnectorEnd): boolean {
  return !!a && a.nodeId === b.nodeId && a.side === b.side && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;
}

/**
 * Brings one connector in line with the nodes it is glued to: dead targets become free ends, cached
 * end points and the path bounds are refreshed. Writes only when something differs (idempotent), so
 * running it after undo/redo is a no-op. `moved` handles a connector dragged on its own: its ends
 * detach and translate with it.
 */
export function reconcileConnector(doc: FacetDoc, id: string, moved = false): boolean {
  const c = doc.getNode(id);
  if (!c || c.type !== 'connector') return false;
  let s: ConnectorEnd = { ...(c.connectorStart ?? { nodeId: null, side: 'auto', x: 0, y: 0 }) };
  let e: ConnectorEnd = { ...(c.connectorEnd ?? { nodeId: null, side: 'auto', x: 100, y: 0 }) };
  // detach dead targets
  for (const end of [s, e]) if (end.nodeId && !attachedNode(doc, end) && !doc.has(end.nodeId)) (end.nodeId = null), (end.side = 'auto');
  if (moved) {
    const expected = connectorGeometry(doc, { ...c, connectorStart: s, connectorEnd: e });
    const dx = c.x - expected.bounds.x;
    const dy = c.y - expected.bounds.y;
    if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
      s = { nodeId: null, side: 'auto', x: expected.start.point.x + dx, y: expected.start.point.y + dy };
      e = { nodeId: null, side: 'auto', x: expected.end.point.x + dx, y: expected.end.point.y + dy };
    }
  }
  const draft: SceneNode = { ...c, connectorStart: s, connectorEnd: e };
  const g = connectorGeometry(doc, draft);
  s = { ...s, x: r2(g.start.point.x), y: r2(g.start.point.y) };
  e = { ...e, x: r2(g.end.point.x), y: r2(g.end.point.y) };
  const b = g.bounds;
  const patch: Partial<SceneNode> = {};
  if (!sameEnd(c.connectorStart, s)) patch.connectorStart = s;
  if (!sameEnd(c.connectorEnd, e)) patch.connectorEnd = e;
  const nb = { x: r2(b.x), y: r2(b.y), width: r2(b.width), height: r2(b.height) };
  if (Math.abs(c.x - nb.x) > 0.01) patch.x = nb.x;
  if (Math.abs(c.y - nb.y) > 0.01) patch.y = nb.y;
  if (Math.abs(c.width - nb.width) > 0.01) patch.width = nb.width;
  if (Math.abs(c.height - nb.height) > 0.01) patch.height = nb.height;
  if (c.rotation) patch.rotation = 0;
  if (!Object.keys(patch).length) return false;
  doc.updateNode(id, patch);
  return true;
}

export function reconcileConnectors(doc: FacetDoc, movedIds?: ReadonlySet<string>): void {
  const ids: string[] = [];
  for (const n of doc.allNodes()) if (n.type === 'connector') ids.push(n.id);
  if (!ids.length) return;
  doc.transact(() => {
    for (const id of ids) reconcileConnector(doc, id, !!movedIds?.has(id));
  });
}

/**
 * Keeps connectors glued to their nodes for every local edit (including edits from the design
 * panels, nudges, undo-merged follow-ups). Runs synchronously after the edit's transaction so the
 * follow-up merges into the same undo step. Returns a stop function.
 */
export function startConnectorSync(doc: FacetDoc): () => void {
  let busy = false;
  const last = new Map<string, string>();
  const endsKey = (c: SceneNode) => JSON.stringify([c.connectorStart, c.connectorEnd, c.lineType]);
  const remember = () => {
    last.clear();
    for (const n of doc.allNodes()) if (n.type === 'connector') last.set(n.id, endsKey(n));
  };
  remember();
  const off = doc.subscribe((ch) => {
    if (busy) return;
    if (!ch.local || doc.undoManager.undoing || doc.undoManager.redoing) {
      remember();
      return;
    }
    busy = true;
    try {
      const moved = new Set<string>();
      // a connector whose own x/y changed while its ends did not was dragged on its own
      for (const id of ch.changedIds) {
        const n = doc.getNode(id);
        if (n?.type === 'connector' && last.get(id) === endsKey(n)) moved.add(id);
      }
      reconcileConnectors(doc, moved);
    } finally {
      busy = false;
      remember();
    }
  });
  return off;
}

// ------------------------------------------------------------------ creation helpers

export const DEFAULT_CONNECTOR_LINE_TYPE: 'straight' | 'elbow' | 'curved' = 'elbow';

export function freeEnd(p: Point): ConnectorEnd {
  return { nodeId: null, side: 'auto', x: p.x, y: p.y };
}

export function gluedEnd(doc: FacetDoc, nodeId: string, side: ConnectorEnd['side']): ConnectorEnd {
  const n = doc.getNode(nodeId);
  const p = n && side !== 'auto' ? sidePoint(doc, n, side).point : n ? nodeCenter(doc, n) : { x: 0, y: 0 };
  return { nodeId, side, x: p.x, y: p.y };
}

/** Creates a connector under `pageId` and fits its bounds. Call inside a transaction for one undo step. */
export function createConnector(
  doc: FacetDoc,
  pageId: string,
  start: ConnectorEnd,
  end: ConnectorEnd,
  init: Partial<SceneNode> = {},
): string {
  return doc.transact(() => {
    const id = doc.createNode({
      lineType: DEFAULT_CONNECTOR_LINE_TYPE,
      ...init,
      type: 'connector',
      parentId: pageId,
      connectorStart: start,
      connectorEnd: end,
    });
    reconcileConnector(doc, id);
    return id;
  });
}

/** Topmost attachable node under `p` (page coords), optionally ignoring some ids. */
export function glueTargetAt(doc: FacetDoc, pageId: string, p: Point, tol: number, ignore?: ReadonlySet<string>): SceneNode | null {
  let found: SceneNode | null = null;
  const walk = (pid: string) => {
    for (const id of doc.getChildIds(pid)) {
      const n = doc.getNode(id);
      if (!n || !n.visible || n.locked) continue;
      if (n.type === 'section') {
        if (!n.contentsHidden) walk(n.id);
        continue;
      }
      if (n.type === 'group') {
        walk(n.id);
        continue;
      }
      if (ignore?.has(n.id) || !isAttachable(n)) continue;
      const l = apply(invert(doc.getWorldMatrix(n.id)), p);
      if (l.x >= -tol && l.y >= -tol && l.x <= n.width + tol && l.y <= n.height + tol) found = n;
    }
  };
  walk(pageId);
  return found;
}
