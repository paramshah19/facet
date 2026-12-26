// Node outline geometry in node-local coordinates (0,0)-(width,height).
// Writes into any CanvasPath (a Path2D or a 2D context) so the renderer and exporters agree.
import type { Point, SceneNode } from '@facet/shared';
import { parsePath, type PathCmd } from './pathData';

type Sink = Pick<CanvasPath, 'moveTo' | 'lineTo' | 'bezierCurveTo' | 'quadraticCurveTo' | 'closePath' | 'ellipse' | 'arcTo' | 'rect'>;

/** Corner radii [tl, tr, br, bl], clamped so adjacent corners never overlap. */
export function cornerRadii(n: Pick<SceneNode, 'width' | 'height' | 'cornerRadius' | 'cornerRadii'>): [number, number, number, number] {
  const w = Math.abs(n.width);
  const h = Math.abs(n.height);
  const r = (n.cornerRadii ?? [n.cornerRadius, n.cornerRadius, n.cornerRadius, n.cornerRadius]).map((v) =>
    Math.max(0, v || 0),
  ) as [number, number, number, number];
  const f = Math.min(
    1,
    w / Math.max(1e-9, r[0] + r[1]),
    w / Math.max(1e-9, r[3] + r[2]),
    h / Math.max(1e-9, r[0] + r[3]),
    h / Math.max(1e-9, r[1] + r[2]),
  );
  return r.map((v) => v * f) as [number, number, number, number];
}

export function roundRectPath(p: Sink, w: number, h: number, radii: [number, number, number, number]): void {
  const [tl, tr, br, bl] = radii;
  if (!tl && !tr && !br && !bl) {
    p.rect(0, 0, w, h);
    return;
  }
  p.moveTo(tl, 0);
  p.lineTo(w - tr, 0);
  if (tr) p.arcTo(w, 0, w, tr, tr);
  p.lineTo(w, h - br);
  if (br) p.arcTo(w, h, w - br, h, br);
  p.lineTo(bl, h);
  if (bl) p.arcTo(0, h, 0, h - bl, bl);
  p.lineTo(0, tl);
  if (tl) p.arcTo(0, 0, tl, 0, tl);
  p.closePath();
}

/** Points of a regular polygon or star, scaled so they exactly fill the node box. */
export function polygonPoints(n: Pick<SceneNode, 'type' | 'width' | 'height' | 'pointCount' | 'innerRadius'>): Point[] {
  const count = Math.max(3, Math.round(n.pointCount ?? (n.type === 'star' ? 5 : 3)));
  const star = n.type === 'star';
  const inner = Math.min(1, Math.max(0.01, n.innerRadius ?? 0.38));
  const raw: Point[] = [];
  const steps = star ? count * 2 : count;
  for (let i = 0; i < steps; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / steps;
    const r = star && i % 2 === 1 ? inner : 1;
    raw.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  const minX = Math.min(...raw.map((p) => p.x));
  const maxX = Math.max(...raw.map((p) => p.x));
  const minY = Math.min(...raw.map((p) => p.y));
  const maxY = Math.max(...raw.map((p) => p.y));
  return raw.map((p) => ({
    x: ((p.x - minX) / (maxX - minX || 1)) * n.width,
    y: ((p.y - minY) / (maxY - minY || 1)) * n.height,
  }));
}

const vectorCache = new WeakMap<object, PathCmd[]>();

/** Vector path commands scaled from pathWidth × pathHeight to the node size. */
export function vectorCommands(n: SceneNode): PathCmd[] {
  const cached = vectorCache.get(n);
  if (cached) return cached;
  const cmds = parsePath(n.path ?? '');
  const sx = n.pathWidth ? n.width / n.pathWidth : 1;
  const sy = n.pathHeight ? n.height / n.pathHeight : 1;
  const scaled = cmds.map((c): PathCmd => {
    switch (c.c) {
      case 'M':
      case 'L':
        return { c: c.c, x: c.x * sx, y: c.y * sy };
      case 'C':
        return { c: 'C', x1: c.x1 * sx, y1: c.y1 * sy, x2: c.x2 * sx, y2: c.y2 * sy, x: c.x * sx, y: c.y * sy };
      case 'Q':
        return { c: 'Q', x1: c.x1 * sx, y1: c.y1 * sy, x: c.x * sx, y: c.y * sy };
      default:
        return c;
    }
  });
  vectorCache.set(n, scaled);
  return scaled;
}

export function commandsToPath(p: Sink, cmds: PathCmd[]): void {
  for (const c of cmds) {
    if (c.c === 'M') p.moveTo(c.x, c.y);
    else if (c.c === 'L') p.lineTo(c.x, c.y);
    else if (c.c === 'C') p.bezierCurveTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y);
    else if (c.c === 'Q') p.quadraticCurveTo(c.x1, c.y1, c.x, c.y);
    else p.closePath();
  }
}

/** True for shapes whose outline is not a closed region (inside/outside strokes become center). */
export function isOpenShape(n: SceneNode): boolean {
  if (n.type === 'line') return true;
  if (n.type === 'vector') return !/z\s*$/i.test((n.path ?? '').trim());
  return false;
}

/** Writes the node's outline into `p`. Text and groups have no outline of their own. */
export function buildOutline(p: Sink, n: SceneNode): void {
  const w = n.width;
  const h = n.height;
  switch (n.type) {
    case 'rectangle':
    case 'frame':
    case 'component':
    case 'instance':
      roundRectPath(p, w, h, cornerRadii(n));
      break;
    case 'ellipse':
      p.ellipse(w / 2, h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
      p.closePath();
      break;
    case 'line':
      p.moveTo(0, 0);
      p.lineTo(w, 0);
      break;
    case 'polygon':
    case 'star': {
      const pts = polygonPoints(n);
      pts.forEach((pt, i) => (i === 0 ? p.moveTo(pt.x, pt.y) : p.lineTo(pt.x, pt.y)));
      p.closePath();
      break;
    }
    case 'vector':
      commandsToPath(p, vectorCommands(n));
      break;
    default:
      p.rect(0, 0, w, h);
  }
}

const pathCache = new WeakMap<object, Path2D>();

/** Cached Path2D of a node's outline (snapshots are immutable, so the node object is the key). */
export function outlinePath(n: SceneNode): Path2D {
  let p = pathCache.get(n);
  if (!p) {
    p = new Path2D();
    buildOutline(p, n);
    pathCache.set(n, p);
  }
  return p;
}
