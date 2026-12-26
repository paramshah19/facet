// Pen and pencil geometry: anchor points with bezier handles → SVG path, freehand simplification.
// Pure, unit tested.
import type { Point } from '@facet/shared';
import { normalizePath, type PathCmd } from '../pathData';

export interface PenAnchor {
  x: number;
  y: number;
  /** Outgoing handle (absolute). Incoming handle mirrors it. Null = corner point. */
  out: Point | null;
}

/** Commands for a pen path. Mirrored handles: incoming = 2·anchor − out. */
export function penCommands(anchors: PenAnchor[], closed: boolean): PathCmd[] {
  if (!anchors.length) return [];
  const cmds: PathCmd[] = [{ c: 'M', x: anchors[0].x, y: anchors[0].y }];
  const seg = (a: PenAnchor, b: PenAnchor) => {
    const c1 = a.out ?? { x: a.x, y: a.y };
    const c2 = b.out ? { x: 2 * b.x - b.out.x, y: 2 * b.y - b.out.y } : { x: b.x, y: b.y };
    if (!a.out && !b.out) cmds.push({ c: 'L', x: b.x, y: b.y });
    else cmds.push({ c: 'C', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: b.x, y: b.y });
  };
  for (let i = 1; i < anchors.length; i++) seg(anchors[i - 1], anchors[i]);
  if (closed && anchors.length > 2) {
    seg(anchors[anchors.length - 1], anchors[0]);
    cmds.push({ c: 'Z' });
  }
  return cmds;
}

/**
 * Builds vector node data from pen anchors given in the parent's coordinate space: the path is
 * normalised to its bounding box, which becomes the node's x/y/width/height.
 */
export function penToVector(
  anchors: PenAnchor[],
  closed: boolean,
): { x: number; y: number; width: number; height: number; path: string; pathWidth: number; pathHeight: number } | null {
  if (anchors.length < 2) return null;
  const norm = normalizePath(penCommands(anchors, closed));
  if (!norm) return null;
  const { bounds, path } = norm;
  return {
    x: bounds.x,
    y: bounds.y,
    width: Math.max(bounds.width, 0.01),
    height: Math.max(bounds.height, 0.01),
    path,
    pathWidth: Math.max(bounds.width, 0.01),
    pathHeight: Math.max(bounds.height, 0.01),
  };
}

function perpDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
}

/** Ramer–Douglas–Peucker polyline simplification. */
export function simplifyPoints(points: Point[], tolerance: number): Point[] {
  if (points.length <= 2) return points.slice();
  let maxD = 0;
  let idx = 0;
  const a = points[0];
  const b = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDist(points[i], a, b);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD <= tolerance) return [a, b];
  const left = simplifyPoints(points.slice(0, idx + 1), tolerance);
  const right = simplifyPoints(points.slice(idx), tolerance);
  return [...left.slice(0, -1), ...right];
}

/** Smooth path through points (Catmull-Rom → cubic Bezier). */
export function smoothCommands(points: Point[]): PathCmd[] {
  if (!points.length) return [];
  const cmds: PathCmd[] = [{ c: 'M', x: points[0].x, y: points[0].y }];
  if (points.length === 2) {
    cmds.push({ c: 'L', x: points[1].x, y: points[1].y });
    return cmds;
  }
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    cmds.push({
      c: 'C',
      x1: p1.x + (p2.x - p0.x) / 6,
      y1: p1.y + (p2.y - p0.y) / 6,
      x2: p2.x - (p3.x - p1.x) / 6,
      y2: p2.y - (p3.y - p1.y) / 6,
      x: p2.x,
      y: p2.y,
    });
  }
  return cmds;
}

/** Freehand stroke (parent space) → vector node data. */
export function pencilToVector(points: Point[], tolerance = 1.5) {
  if (points.length < 2) return null;
  const simple = simplifyPoints(points, tolerance);
  const norm = normalizePath(smoothCommands(simple));
  if (!norm) return null;
  const { bounds, path } = norm;
  return {
    x: bounds.x,
    y: bounds.y,
    width: Math.max(bounds.width, 0.01),
    height: Math.max(bounds.height, 0.01),
    path,
    pathWidth: Math.max(bounds.width, 0.01),
    pathHeight: Math.max(bounds.height, 0.01),
  };
}
