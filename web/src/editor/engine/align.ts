// Alignment and distribution of rects. Returns per-rect deltas (page space). Pure, unit tested.
import type { Point, Rect } from '@facet/shared';
import { unionRects } from '@facet/shared';

export type AlignOp = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

/** Deltas aligning each rect to `target` (default: union of the rects). */
export function alignRects(rects: Rect[], op: AlignOp, target?: Rect): Point[] {
  const t = target ?? unionRects(rects);
  if (!t) return rects.map(() => ({ x: 0, y: 0 }));
  return rects.map((r) => {
    switch (op) {
      case 'left':
        return { x: t.x - r.x, y: 0 };
      case 'hcenter':
        return { x: t.x + t.width / 2 - (r.x + r.width / 2), y: 0 };
      case 'right':
        return { x: t.x + t.width - (r.x + r.width), y: 0 };
      case 'top':
        return { x: 0, y: t.y - r.y };
      case 'vcenter':
        return { x: 0, y: t.y + t.height / 2 - (r.y + r.height / 2) };
      case 'bottom':
        return { x: 0, y: t.y + t.height - (r.y + r.height) };
    }
  });
}

/**
 * Deltas giving equal gaps between rects along an axis. The outermost rects stay put (sorted
 * by their start). Fewer than three rects: no change.
 */
export function distributeRects(rects: Rect[], axis: 'x' | 'y'): Point[] {
  const out = rects.map(() => ({ x: 0, y: 0 }));
  if (rects.length < 3) return out;
  const pos = (r: Rect) => (axis === 'x' ? r.x : r.y);
  const len = (r: Rect) => (axis === 'x' ? r.width : r.height);
  const order = rects.map((r, i) => i).sort((a, b) => pos(rects[a]) - pos(rects[b]) || a - b);
  const first = rects[order[0]];
  const start = pos(first);
  const end = Math.max(...rects.map((r) => pos(r) + len(r)));
  const total = rects.reduce((s, r) => s + len(r), 0);
  const gap = (end - start - total) / (rects.length - 1);
  let cursor = start;
  for (const i of order) {
    const d = cursor - pos(rects[i]);
    out[i] = axis === 'x' ? { x: d, y: 0 } : { x: 0, y: d };
    cursor += len(rects[i]) + gap;
  }
  return out;
}
