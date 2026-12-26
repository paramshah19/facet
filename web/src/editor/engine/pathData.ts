// SVG path data: parse to absolute M/L/C/Q/Z commands, serialize, transform and measure.
// Used by the renderer (vector nodes), the pen/pencil tools and hit testing.
import type { Point, Rect } from '@facet/shared';

export type PathCmd =
  | { c: 'M'; x: number; y: number }
  | { c: 'L'; x: number; y: number }
  | { c: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { c: 'Q'; x1: number; y1: number; x: number; y: number }
  | { c: 'Z' };

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

/** Parses SVG path data. Unsupported/invalid input yields as many commands as could be read. */
export function parsePath(d: string): PathCmd[] {
  const out: PathCmd[] = [];
  const segs = d.match(/[MmLlHhVvCcSsQqTtAaZz][^MmLlHhVvCcSsQqTtAaZz]*/g) ?? [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCtrl: Point | null = null;
  let lastQuad: Point | null = null;
  for (const seg of segs) {
    const type = seg[0];
    const nums = (seg.slice(1).match(NUM) ?? []).map(Number);
    const rel = type === type.toLowerCase() && type !== 'Z' && type !== 'z';
    const T = type.toUpperCase();
    let i = 0;
    const take = (n: number) => {
      const r = nums.slice(i, i + n);
      i += n;
      return r;
    };
    const has = (n: number) => i + n <= nums.length;
    if (T === 'Z') {
      out.push({ c: 'Z' });
      cx = sx;
      cy = sy;
      lastCtrl = lastQuad = null;
      continue;
    }
    let first = true;
    do {
      if (T === 'M' && has(2)) {
        let [x, y] = take(2);
        if (rel) (x += cx), (y += cy);
        if (first) {
          out.push({ c: 'M', x, y });
          sx = x;
          sy = y;
        } else out.push({ c: 'L', x, y });
        cx = x;
        cy = y;
        lastCtrl = lastQuad = null;
      } else if (T === 'L' && has(2)) {
        let [x, y] = take(2);
        if (rel) (x += cx), (y += cy);
        out.push({ c: 'L', x, y });
        cx = x;
        cy = y;
        lastCtrl = lastQuad = null;
      } else if (T === 'H' && has(1)) {
        let [x] = take(1);
        if (rel) x += cx;
        out.push({ c: 'L', x, y: cy });
        cx = x;
        lastCtrl = lastQuad = null;
      } else if (T === 'V' && has(1)) {
        let [y] = take(1);
        if (rel) y += cy;
        out.push({ c: 'L', x: cx, y });
        cy = y;
        lastCtrl = lastQuad = null;
      } else if (T === 'C' && has(6)) {
        let [x1, y1, x2, y2, x, y] = take(6);
        if (rel) (x1 += cx), (y1 += cy), (x2 += cx), (y2 += cy), (x += cx), (y += cy);
        out.push({ c: 'C', x1, y1, x2, y2, x, y });
        lastCtrl = { x: x2, y: y2 };
        lastQuad = null;
        cx = x;
        cy = y;
      } else if (T === 'S' && has(4)) {
        let [x2, y2, x, y] = take(4);
        if (rel) (x2 += cx), (y2 += cy), (x += cx), (y += cy);
        const x1: number = lastCtrl ? 2 * cx - lastCtrl.x : cx;
        const y1: number = lastCtrl ? 2 * cy - lastCtrl.y : cy;
        out.push({ c: 'C', x1, y1, x2, y2, x, y });
        lastCtrl = { x: x2, y: y2 };
        lastQuad = null;
        cx = x;
        cy = y;
      } else if (T === 'Q' && has(4)) {
        let [x1, y1, x, y] = take(4);
        if (rel) (x1 += cx), (y1 += cy), (x += cx), (y += cy);
        out.push({ c: 'Q', x1, y1, x, y });
        lastQuad = { x: x1, y: y1 };
        lastCtrl = null;
        cx = x;
        cy = y;
      } else if (T === 'T' && has(2)) {
        let [x, y] = take(2);
        if (rel) (x += cx), (y += cy);
        const x1: number = lastQuad ? 2 * cx - lastQuad.x : cx;
        const y1: number = lastQuad ? 2 * cy - lastQuad.y : cy;
        out.push({ c: 'Q', x1, y1, x, y });
        lastQuad = { x: x1, y: y1 };
        lastCtrl = null;
        cx = x;
        cy = y;
      } else if (T === 'A' && has(7)) {
        let [rx, ry, rot, large, sweep, x, y] = take(7);
        if (rel) (x += cx), (y += cy);
        out.push(...arcToCubics(cx, cy, rx, ry, rot, !!large, !!sweep, x, y));
        cx = x;
        cy = y;
        lastCtrl = lastQuad = null;
      } else break;
      first = false;
    } while (i < nums.length);
  }
  return out;
}

function arcToCubics(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  angle: number,
  large: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
): PathCmd[] {
  if (rx === 0 || ry === 0) return [{ c: 'L', x: x2, y: y2 }];
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.ceil(Math.abs(dt) / (Math.PI / 2));
  const out: PathCmd[] = [];
  const step = dt / n;
  const k = (4 / 3) * Math.tan(step / 4);
  let t = t1;
  const pt = (a: number) => ({
    x: cx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin,
    y: cy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos,
  });
  const deriv = (a: number) => ({
    x: -rx * Math.sin(a) * cos - ry * Math.cos(a) * sin,
    y: -rx * Math.sin(a) * sin + ry * Math.cos(a) * cos,
  });
  for (let i = 0; i < n; i++) {
    const a1 = t;
    const a2 = t + step;
    const p1 = pt(a1);
    const p2 = pt(a2);
    const d1 = deriv(a1);
    const d2 = deriv(a2);
    out.push({
      c: 'C',
      x1: p1.x + k * d1.x,
      y1: p1.y + k * d1.y,
      x2: p2.x - k * d2.x,
      y2: p2.y - k * d2.y,
      x: p2.x,
      y: p2.y,
    });
    t = a2;
  }
  return out;
}

const fmt = (n: number) => {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

export function serializePath(cmds: PathCmd[]): string {
  return cmds
    .map((c) => {
      switch (c.c) {
        case 'M':
        case 'L':
          return `${c.c}${fmt(c.x)} ${fmt(c.y)}`;
        case 'C':
          return `C${fmt(c.x1)} ${fmt(c.y1)} ${fmt(c.x2)} ${fmt(c.y2)} ${fmt(c.x)} ${fmt(c.y)}`;
        case 'Q':
          return `Q${fmt(c.x1)} ${fmt(c.y1)} ${fmt(c.x)} ${fmt(c.y)}`;
        case 'Z':
          return 'Z';
      }
    })
    .join(' ');
}

export function mapPath(cmds: PathCmd[], f: (p: Point) => Point): PathCmd[] {
  return cmds.map((c) => {
    switch (c.c) {
      case 'M':
      case 'L': {
        const p = f(c);
        return { c: c.c, x: p.x, y: p.y };
      }
      case 'C': {
        const a = f({ x: c.x1, y: c.y1 });
        const b = f({ x: c.x2, y: c.y2 });
        const p = f(c);
        return { c: 'C', x1: a.x, y1: a.y, x2: b.x, y2: b.y, x: p.x, y: p.y };
      }
      case 'Q': {
        const a = f({ x: c.x1, y: c.y1 });
        const p = f(c);
        return { c: 'Q', x1: a.x, y1: a.y, x: p.x, y: p.y };
      }
      default:
        return c;
    }
  });
}

function cubicExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
  // derivative coefficients of the cubic Bezier
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const ts: number[] = [];
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) ts.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      ts.push((-b + s) / (2 * a), (-b - s) / (2 * a));
    }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

/** Tight bounding box of the path geometry (curves included). */
export function pathBounds(cmds: PathCmd[]): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  for (const c of cmds) {
    if (c.c === 'M') {
      add(c.x, c.y);
      cx = sx = c.x;
      cy = sy = c.y;
    } else if (c.c === 'L') {
      add(c.x, c.y);
      cx = c.x;
      cy = c.y;
    } else if (c.c === 'C') {
      add(c.x, c.y);
      for (const t of [...cubicExtrema(cx, c.x1, c.x2, c.x), ...cubicExtrema(cy, c.y1, c.y2, c.y)])
        add(cubicAt(cx, c.x1, c.x2, c.x, t), cubicAt(cy, c.y1, c.y2, c.y, t));
      cx = c.x;
      cy = c.y;
    } else if (c.c === 'Q') {
      // elevate to cubic for extrema
      const x1 = cx + (2 / 3) * (c.x1 - cx);
      const y1 = cy + (2 / 3) * (c.y1 - cy);
      const x2 = c.x + (2 / 3) * (c.x1 - c.x);
      const y2 = c.y + (2 / 3) * (c.y1 - c.y);
      add(c.x, c.y);
      for (const t of [...cubicExtrema(cx, x1, x2, c.x), ...cubicExtrema(cy, y1, y2, c.y)])
        add(cubicAt(cx, x1, x2, c.x, t), cubicAt(cy, y1, y2, c.y, t));
      cx = c.x;
      cy = c.y;
    } else {
      cx = sx;
      cy = sy;
    }
  }
  if (minX === Infinity) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Flattens the path into polylines (one per subpath) for hit testing. */
export function flattenPath(cmds: PathCmd[], segments = 12): { points: Point[]; closed: boolean }[] {
  const out: { points: Point[]; closed: boolean }[] = [];
  let cur: { points: Point[]; closed: boolean } | null = null;
  let cx = 0;
  let cy = 0;
  for (const c of cmds) {
    if (c.c === 'M') {
      cur = { points: [{ x: c.x, y: c.y }], closed: false };
      out.push(cur);
      cx = c.x;
      cy = c.y;
      continue;
    }
    if (!cur) {
      cur = { points: [{ x: cx, y: cy }], closed: false };
      out.push(cur);
    }
    if (c.c === 'L') {
      cur.points.push({ x: c.x, y: c.y });
      cx = c.x;
      cy = c.y;
    } else if (c.c === 'C') {
      for (let i = 1; i <= segments; i++) {
        const t = i / segments;
        cur.points.push({ x: cubicAt(cx, c.x1, c.x2, c.x, t), y: cubicAt(cy, c.y1, c.y2, c.y, t) });
      }
      cx = c.x;
      cy = c.y;
    } else if (c.c === 'Q') {
      for (let i = 1; i <= segments; i++) {
        const t = i / segments;
        const u = 1 - t;
        cur.points.push({ x: u * u * cx + 2 * u * t * c.x1 + t * t * c.x, y: u * u * cy + 2 * u * t * c.y1 + t * t * c.y });
      }
      cx = c.x;
      cy = c.y;
    } else if (c.c === 'Z') {
      cur.closed = true;
      const p0 = cur.points[0];
      cx = p0.x;
      cy = p0.y;
      cur = null;
    }
  }
  return out;
}

/**
 * Normalises a path drawn in some coordinate space to its own bounding box: returns the path
 * translated so its bbox starts at (0,0), and the bbox (whose x/y is where the node should go).
 * Zero-size axes get a size of 0 (straight lines).
 */
export function normalizePath(cmds: PathCmd[]): { path: string; bounds: Rect } | null {
  const b = pathBounds(cmds);
  if (!b) return null;
  const moved = mapPath(cmds, (p) => ({ x: p.x - b.x, y: p.y - b.y }));
  return { path: serializePath(moved), bounds: b };
}
