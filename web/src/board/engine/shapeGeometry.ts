// Geometry of whiteboard shapes (FigJam-style). Pure; writes into any CanvasPath so the renderer,
// hit testing and ghost previews agree.
import type { BoardShapeType, Point, SceneNode } from '@facet/shared';

type Sink = Pick<CanvasPath, 'moveTo' | 'lineTo' | 'bezierCurveTo' | 'closePath' | 'ellipse' | 'arcTo' | 'rect' | 'quadraticCurveTo'>;

export const BOARD_SHAPE_INFO: { type: BoardShapeType; label: string }[] = [
  { type: 'square', label: 'Square' },
  { type: 'ellipse', label: 'Circle' },
  { type: 'diamond', label: 'Diamond' },
  { type: 'triangle', label: 'Triangle' },
  { type: 'triangle-down', label: 'Inverted triangle' },
  { type: 'rounded', label: 'Rounded square' },
  { type: 'parallelogram', label: 'Parallelogram' },
  { type: 'parallelogram-left', label: 'Parallelogram (left)' },
  { type: 'trapezoid', label: 'Trapezoid' },
  { type: 'hexagon', label: 'Hexagon' },
  { type: 'pentagon', label: 'Pentagon' },
  { type: 'octagon', label: 'Octagon' },
  { type: 'star', label: 'Star' },
  { type: 'cylinder', label: 'Cylinder' },
  { type: 'document', label: 'Document' },
  { type: 'chevron', label: 'Chevron' },
  { type: 'arrow-right', label: 'Arrow right' },
  { type: 'arrow-left', label: 'Arrow left' },
  { type: 'plus', label: 'Plus' },
  { type: 'speech', label: 'Speech bubble' },
];

export function shapeLabel(t: BoardShapeType): string {
  return BOARD_SHAPE_INFO.find((s) => s.type === t)?.label ?? t;
}

const P = (x: number, y: number): Point => ({ x, y });

/** Polygon outline for polygonal shape types, null for curved ones. */
export function shapePolygon(type: BoardShapeType, w: number, h: number): Point[] | null {
  switch (type) {
    case 'diamond':
      return [P(w / 2, 0), P(w, h / 2), P(w / 2, h), P(0, h / 2)];
    case 'triangle':
      return [P(w / 2, 0), P(w, h), P(0, h)];
    case 'triangle-down':
      return [P(0, 0), P(w, 0), P(w / 2, h)];
    case 'parallelogram': {
      const s = w * 0.2;
      return [P(s, 0), P(w, 0), P(w - s, h), P(0, h)];
    }
    case 'parallelogram-left': {
      const s = w * 0.2;
      return [P(0, 0), P(w - s, 0), P(w, h), P(s, h)];
    }
    case 'trapezoid': {
      const s = w * 0.2;
      return [P(s, 0), P(w - s, 0), P(w, h), P(0, h)];
    }
    case 'hexagon': {
      const s = w * 0.25;
      return [P(s, 0), P(w - s, 0), P(w, h / 2), P(w - s, h), P(s, h), P(0, h / 2)];
    }
    case 'pentagon':
      return [P(w / 2, 0), P(w, h * 0.38), P(w * 0.81, h), P(w * 0.19, h), P(0, h * 0.38)];
    case 'octagon': {
      const c = Math.min(w, h) * 0.29;
      return [P(c, 0), P(w - c, 0), P(w, c), P(w, h - c), P(w - c, h), P(c, h), P(0, h - c), P(0, c)];
    }
    case 'star': {
      const pts: Point[] = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 ? 0.4 : 1;
        pts.push(P(Math.cos(a) * r, Math.sin(a) * r));
      }
      const minX = Math.min(...pts.map((p) => p.x));
      const maxX = Math.max(...pts.map((p) => p.x));
      const minY = Math.min(...pts.map((p) => p.y));
      const maxY = Math.max(...pts.map((p) => p.y));
      return pts.map((p) => P(((p.x - minX) / (maxX - minX)) * w, ((p.y - minY) / (maxY - minY)) * h));
    }
    case 'chevron': {
      const s = Math.min(w * 0.3, h * 0.5);
      return [P(0, 0), P(w - s, 0), P(w, h / 2), P(w - s, h), P(0, h), P(s, h / 2)];
    }
    case 'arrow-right': {
      const hd = Math.min(w * 0.4, h * 0.7);
      return [P(0, h * 0.25), P(w - hd, h * 0.25), P(w - hd, 0), P(w, h / 2), P(w - hd, h), P(w - hd, h * 0.75), P(0, h * 0.75)];
    }
    case 'arrow-left': {
      const hd = Math.min(w * 0.4, h * 0.7);
      return [P(w, h * 0.25), P(hd, h * 0.25), P(hd, 0), P(0, h / 2), P(hd, h), P(hd, h * 0.75), P(w, h * 0.75)];
    }
    case 'plus': {
      const tx = w / 3;
      const ty = h / 3;
      return [P(tx, 0), P(2 * tx, 0), P(2 * tx, ty), P(w, ty), P(w, 2 * ty), P(2 * tx, 2 * ty), P(2 * tx, h), P(tx, h), P(tx, 2 * ty), P(0, 2 * ty), P(0, ty), P(tx, ty)];
    }
    default:
      return null;
  }
}

function roundedPolygon(p: Sink, pts: Point[], r: number): void {
  const n = pts.length;
  if (r <= 0.01) {
    pts.forEach((pt, i) => (i ? p.lineTo(pt.x, pt.y) : p.moveTo(pt.x, pt.y)));
    p.closePath();
    return;
  }
  const mid = (a: Point, b: Point) => P((a.x + b.x) / 2, (a.y + b.y) / 2);
  const s = mid(pts[n - 1], pts[0]);
  p.moveTo(s.x, s.y);
  for (let i = 0; i < n; i++) {
    const v = pts[i];
    const m = mid(v, pts[(i + 1) % n]);
    p.arcTo(v.x, v.y, m.x, m.y, r);
  }
  p.closePath();
}

function roundRect(p: Sink, w: number, h: number, r: number): void {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (!r) {
    p.rect(0, 0, w, h);
    return;
  }
  p.moveTo(r, 0);
  p.lineTo(w - r, 0);
  p.arcTo(w, 0, w, r, r);
  p.lineTo(w, h - r);
  p.arcTo(w, h, w - r, h, r);
  p.lineTo(r, h);
  p.arcTo(0, h, 0, h - r, r);
  p.lineTo(0, r);
  p.arcTo(0, 0, r, 0, r);
  p.closePath();
}

/** Writes a shape outline in local coordinates (0,0)-(w,h). `radius` is the corner radius. */
export function buildShapePath(p: Sink, type: BoardShapeType, w: number, h: number, radius = 4): void {
  w = Math.max(0.01, w);
  h = Math.max(0.01, h);
  const poly = shapePolygon(type, w, h);
  if (poly) {
    roundedPolygon(p, poly, Math.min(radius, Math.min(w, h) / 6));
    return;
  }
  switch (type) {
    case 'ellipse':
      p.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      p.closePath();
      return;
    case 'rounded':
      roundRect(p, w, h, Math.min(24, Math.min(w, h) * 0.3));
      return;
    case 'cylinder': {
      const ry = Math.min(h * 0.16, w * 0.25);
      p.moveTo(0, ry);
      p.ellipse(w / 2, ry, w / 2, ry, 0, Math.PI, Math.PI * 2);
      p.lineTo(w, h - ry);
      p.ellipse(w / 2, h - ry, w / 2, ry, 0, 0, Math.PI);
      p.closePath();
      p.moveTo(0, ry);
      p.ellipse(w / 2, ry, w / 2, ry, 0, Math.PI, 0, true);
      return;
    }
    case 'document': {
      const a = h * 0.12;
      p.moveTo(0, 0);
      p.lineTo(w, 0);
      p.lineTo(w, h - a);
      p.bezierCurveTo(w * 0.8, h - a * 2.6, w * 0.65, h - a * 2.6, w * 0.5, h - a);
      p.bezierCurveTo(w * 0.35, h + a * 0.6, w * 0.2, h + a * 0.6, 0, h - a);
      p.closePath();
      return;
    }
    case 'speech': {
      const hb = h * 0.82;
      const r = Math.min(16, hb / 3, w / 4);
      p.moveTo(r, 0);
      p.lineTo(w - r, 0);
      p.arcTo(w, 0, w, r, r);
      p.lineTo(w, hb - r);
      p.arcTo(w, hb, w - r, hb, r);
      p.lineTo(w * 0.4, hb);
      p.lineTo(w * 0.2, h);
      p.lineTo(w * 0.22, hb);
      p.lineTo(r, hb);
      p.arcTo(0, hb, 0, hb - r, r);
      p.lineTo(0, r);
      p.arcTo(0, 0, r, 0, r);
      p.closePath();
      return;
    }
    default:
      roundRect(p, w, h, radius);
  }
}

export interface TextRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part of a shape where the label is laid out (centered both ways). */
export function shapeTextRect(type: BoardShapeType, w: number, h: number): TextRect {
  const pad = 8;
  let r: TextRect;
  switch (type) {
    case 'ellipse':
      r = { x: w * 0.146, y: h * 0.146, width: w * 0.708, height: h * 0.708 };
      break;
    case 'diamond':
      r = { x: w * 0.25, y: h * 0.25, width: w * 0.5, height: h * 0.5 };
      break;
    case 'triangle':
      r = { x: w * 0.25, y: h * 0.42, width: w * 0.5, height: h * 0.5 };
      break;
    case 'triangle-down':
      r = { x: w * 0.25, y: h * 0.08, width: w * 0.5, height: h * 0.5 };
      break;
    case 'parallelogram':
    case 'parallelogram-left':
    case 'trapezoid':
      r = { x: w * 0.2, y: 0, width: w * 0.6, height: h };
      break;
    case 'hexagon':
      r = { x: w * 0.15, y: 0, width: w * 0.7, height: h };
      break;
    case 'pentagon':
      r = { x: w * 0.14, y: h * 0.2, width: w * 0.72, height: h * 0.75 };
      break;
    case 'octagon':
      r = { x: w * 0.1, y: h * 0.1, width: w * 0.8, height: h * 0.8 };
      break;
    case 'star':
      r = { x: w * 0.28, y: h * 0.35, width: w * 0.44, height: h * 0.4 };
      break;
    case 'cylinder': {
      const ry = Math.min(h * 0.16, w * 0.25);
      r = { x: 0, y: ry * 2, width: w, height: h - ry * 3 };
      break;
    }
    case 'document':
      r = { x: 0, y: 0, width: w, height: h * 0.86 };
      break;
    case 'speech':
      r = { x: 0, y: 0, width: w, height: h * 0.82 };
      break;
    case 'chevron':
      r = { x: w * 0.25, y: 0, width: w * 0.5, height: h };
      break;
    case 'arrow-right':
      r = { x: 0, y: h * 0.25, width: w * 0.72, height: h * 0.5 };
      break;
    case 'arrow-left':
      r = { x: w * 0.28, y: h * 0.25, width: w * 0.72, height: h * 0.5 };
      break;
    case 'plus':
      r = { x: w / 3, y: h / 3, width: w / 3, height: h / 3 };
      break;
    default:
      r = { x: 0, y: 0, width: w, height: h };
  }
  return { x: r.x + pad, y: r.y + pad, width: Math.max(8, r.width - pad * 2), height: Math.max(8, r.height - pad * 2) };
}

export function pointInPoly(p: Point, pts: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || 1e-12) + a.x) inside = !inside;
  }
  return inside;
}

/** Does local point `p` hit a shape/sticky body (filled)? `tol` grows the hit area. */
export function hitBoardBody(n: Pick<SceneNode, 'type' | 'shapeType' | 'width' | 'height'>, p: Point, tol: number): boolean {
  const w = n.width;
  const h = n.height;
  if (n.type === 'shape') {
    if (n.shapeType === 'ellipse') {
      const rx = w / 2 + tol;
      const ry = h / 2 + tol;
      const nx = (p.x - w / 2) / Math.max(rx, 1e-6);
      const ny = (p.y - h / 2) / Math.max(ry, 1e-6);
      return nx * nx + ny * ny <= 1;
    }
    const poly = shapePolygon(n.shapeType ?? 'square', w, h);
    if (poly) {
      if (pointInPoly(p, poly)) return true;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
        if (Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) <= tol) return true;
      }
      return false;
    }
  }
  return p.x >= -tol && p.y >= -tol && p.x <= w + tol && p.y <= h + tol;
}
