// Snapping to sibling/parent edges and centres, equal spacing, and the pixel grid. Pure, unit tested.
import type { Rect } from '@facet/shared';

/** A guide line: vertical (axis 'x', at x = pos) or horizontal (axis 'y', at y = pos), spanning from→to. */
export interface SnapGuide {
  axis: 'x' | 'y';
  pos: number;
  from: number;
  to: number;
}

/** Equal-spacing marker: gap segments along `axis` drawn at cross-axis coordinate `cross`. */
export interface SpacingGuide {
  axis: 'x' | 'y';
  gaps: { a: number; b: number; cross: number }[];
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: SnapGuide[];
  spacing: SpacingGuide[];
}

const edges = (r: Rect, axis: 'x' | 'y') =>
  axis === 'x' ? [r.x, r.x + r.width / 2, r.x + r.width] : [r.y, r.y + r.height / 2, r.y + r.height];

interface Candidate {
  delta: number;
  spacing?: SpacingGuide;
}

function bestEdgeSnap(moving: Rect, targets: Rect[], axis: 'x' | 'y', threshold: number): Candidate | null {
  let best: Candidate | null = null;
  const mine = edges(moving, axis);
  for (const t of targets) {
    for (const te of edges(t, axis)) {
      for (const me of mine) {
        const d = te - me;
        if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d };
      }
    }
  }
  return best;
}

function overlapsCross(a: Rect, b: Rect, axis: 'x' | 'y'): boolean {
  return axis === 'x' ? a.y < b.y + b.height && b.y < a.y + a.height : a.x < b.x + b.width && b.x < a.x + a.width;
}

const lo = (r: Rect, axis: 'x' | 'y') => (axis === 'x' ? r.x : r.y);
const hi = (r: Rect, axis: 'x' | 'y') => (axis === 'x' ? r.x + r.width : r.y + r.height);
const size = (r: Rect, axis: 'x' | 'y') => (axis === 'x' ? r.width : r.height);
const crossMid = (rs: Rect[], axis: 'x' | 'y') => {
  const c = rs.map((r) => (axis === 'x' ? r.y + r.height / 2 : r.x + r.width / 2));
  return c.reduce((a, b) => a + b, 0) / Math.max(1, c.length);
};

/** Equal-spacing snaps along one axis among targets that overlap the moving rect on the cross axis. */
function bestSpacingSnap(moving: Rect, targets: Rect[], axis: 'x' | 'y', threshold: number): Candidate | null {
  const row = targets.filter((t) => overlapsCross(t, moving, axis)).sort((a, b) => lo(a, axis) - lo(b, axis));
  if (!row.length) return null;
  const mLo = lo(moving, axis);
  const mHi = hi(moving, axis);
  const before = row.filter((t) => hi(t, axis) <= mLo + threshold).pop();
  const after = row.find((t) => lo(t, axis) >= mHi - threshold);
  let best: Candidate | null = null;
  const consider = (delta: number, make: () => SpacingGuide) => {
    if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, spacing: make() };
  };
  const cross = (rs: Rect[]) => crossMid(rs, axis);
  // centred between two neighbours
  if (before && after) {
    const free = lo(after, axis) - hi(before, axis) - size(moving, axis);
    if (free >= 0) {
      const target = hi(before, axis) + free / 2;
      consider(target - mLo, () => {
        const c = cross([before, after, moving]);
        const g = free / 2;
        return {
          axis,
          gaps: [
            { a: hi(before, axis), b: hi(before, axis) + g, cross: c },
            { a: lo(after, axis) - g, b: lo(after, axis), cross: c },
          ],
        };
      });
    }
  }
  // repeat an existing gap between consecutive neighbours
  const gaps: { a: Rect; b: Rect; gap: number }[] = [];
  for (let i = 1; i < row.length; i++) {
    const g = lo(row[i], axis) - hi(row[i - 1], axis);
    if (g > 0) gaps.push({ a: row[i - 1], b: row[i], gap: g });
  }
  for (const g of gaps) {
    if (before) {
      consider(hi(before, axis) + g.gap - mLo, () => {
        const c = cross([before, moving]);
        return {
          axis,
          gaps: [
            { a: hi(g.a, axis), b: lo(g.b, axis), cross: crossMid([g.a, g.b], axis) },
            { a: hi(before, axis), b: hi(before, axis) + g.gap, cross: c },
          ],
        };
      });
    }
    if (after) {
      consider(lo(after, axis) - g.gap - mHi, () => {
        const c = cross([after, moving]);
        return {
          axis,
          gaps: [
            { a: hi(g.a, axis), b: lo(g.b, axis), cross: crossMid([g.a, g.b], axis) },
            { a: lo(after, axis) - g.gap, b: lo(after, axis), cross: c },
          ],
        };
      });
    }
  }
  return best;
}

/** Guides for every target edge/centre that lines up with the (already snapped) moving rect. */
export function alignmentGuides(moving: Rect, targets: Rect[], eps = 0.5): SnapGuide[] {
  const out: SnapGuide[] = [];
  for (const axis of ['x', 'y'] as const) {
    const mine = edges(moving, axis);
    const seen = new Map<number, SnapGuide>();
    for (const t of targets) {
      for (const te of edges(t, axis)) {
        if (!mine.some((m) => Math.abs(m - te) <= eps)) continue;
        const key = Math.round(te * 2) / 2;
        const span = axis === 'x' ? [t.y, t.y + t.height, moving.y, moving.y + moving.height] : [t.x, t.x + t.width, moving.x, moving.x + moving.width];
        const g = seen.get(key) ?? { axis, pos: te, from: Infinity, to: -Infinity };
        g.from = Math.min(g.from, ...span);
        g.to = Math.max(g.to, ...span);
        seen.set(key, g);
      }
    }
    out.push(...seen.values());
  }
  return out;
}

/**
 * Snaps a moving rect against target rects (siblings, parent). `threshold` is in page units
 * (typically 6 screen px / zoom). Returns the correction to apply and the guides to draw.
 */
export function snapRect(
  moving: Rect,
  targets: Rect[],
  threshold: number,
  opts: { x?: boolean; y?: boolean; spacing?: boolean } = {},
): SnapResult {
  let dx = 0;
  let dy = 0;
  const spacing: SpacingGuide[] = [];
  for (const axis of ['x', 'y'] as const) {
    if (opts[axis] === false) continue;
    const e = bestEdgeSnap(moving, targets, axis, threshold);
    const s = opts.spacing === false ? null : bestSpacingSnap(moving, targets, axis, threshold);
    const pick = s && (!e || Math.abs(s.delta) < Math.abs(e.delta) - 1e-9) ? s : e;
    if (!pick) continue;
    if (axis === 'x') dx = pick.delta;
    else dy = pick.delta;
    if (pick.spacing) spacing.push(pick.spacing);
  }
  const snapped = { ...moving, x: moving.x + dx, y: moving.y + dy };
  return { dx, dy, guides: alignmentGuides(snapped, targets), spacing };
}

/** Snaps a single coordinate (e.g. a dragged edge) to the nearest candidate within threshold. */
export function snapValue(v: number, candidates: number[], threshold: number): { value: number; snapped: number | null } {
  let best: number | null = null;
  for (const c of candidates) if (Math.abs(c - v) <= threshold && (best === null || Math.abs(c - v) < Math.abs(best - v))) best = c;
  return { value: best ?? v, snapped: best };
}

export function snapCandidates(targets: Rect[], axis: 'x' | 'y'): number[] {
  return targets.flatMap((t) => edges(t, axis));
}

/** Rounds to the pixel grid. */
export function roundToPixel(v: number): number {
  return Math.round(v);
}
