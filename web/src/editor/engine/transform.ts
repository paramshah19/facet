// Transform math: resize (8 handles, rotated nodes, Shift/Alt), rotate, move, reparent with
// coordinate conversion. Pure functions on matrices plus thin FacetDoc helpers. Unit tested.
import {
  FRAME_LIKE_TYPES,
  apply,
  invert,
  localMatrix,
  multiply,
  normalizeDegrees,
  rotate,
  translate,
  type FacetDoc,
  type Matrix,
  type Point,
  type Rect,
  type SceneNode,
} from '@facet/shared';

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Handle direction: -1 = left/top edge, 1 = right/bottom edge, 0 = not moving that axis. */
export function handleDir(h: Handle): { hx: -1 | 0 | 1; hy: -1 | 0 | 1 } {
  return {
    hx: h.includes('e') ? 1 : h.includes('w') ? -1 : 0,
    hy: h.includes('s') ? 1 : h.includes('n') ? -1 : 0,
  };
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
}

/** Local transform (relative to the parent) that places a box of size w×h at `world`. */
export function transformFromWorld(
  world: Matrix,
  parentWorld: Matrix,
  w: number,
  h: number,
  preferFlipY = false,
): { x: number; y: number; rotation: number; flipX: boolean; flipY: boolean } {
  const L = multiply(invert(parentWorld), world);
  const det = L[0] * L[3] - L[1] * L[2];
  const angle = (Math.atan2(L[1], L[0]) * 180) / Math.PI;
  let rotation: number;
  let flipX = false;
  let flipY = false;
  if (det >= 0) rotation = angle;
  else if (preferFlipY) {
    flipY = true;
    rotation = angle;
  } else {
    flipX = true;
    rotation = angle - 180;
  }
  const c = apply(L, { x: w / 2, y: h / 2 });
  return { x: round(c.x - w / 2), y: round(c.y - h / 2), rotation: round(normalizeDegrees(rotation)), flipX, flipY };
}

function round(v: number): number {
  return Math.round(v * 1e6) / 1e6;
}

export interface ResizeOptions {
  keepRatio?: boolean;
  fromCenter?: boolean;
  /** Minimum absolute size (default 0.01). */
  min?: number;
}

/**
 * Resizes a box (local transform relative to its parent) by dragging `handle` from `start` to
 * `pointer` (both in the parent's coordinate space... or page space when `parentWorld` is given).
 * Works in the box's own rotated frame, so rotated nodes resize along their edges.
 */
export function resizeBox(
  box: Box,
  parentWorld: Matrix,
  handle: Handle,
  start: Point,
  pointer: Point,
  opts: ResizeOptions = {},
): Box {
  const min = opts.min ?? 0.01;
  const L = localMatrix(box);
  const W = multiply(parentWorld, L);
  const inv = invert(W);
  const s = apply(inv, start);
  const p = apply(inv, pointer);
  const dx = p.x - s.x;
  const dy = p.y - s.y;
  const { hx, hy } = handleDir(handle);
  const w = box.width;
  const h = box.height;
  let left = 0;
  let right = w;
  let top = 0;
  let bottom = h;
  if (hx === 1) right = w + dx;
  if (hx === -1) left = dx;
  if (hy === 1) bottom = h + dy;
  if (hy === -1) top = dy;
  if (opts.fromCenter) {
    if (hx === 1) left = -dx;
    if (hx === -1) right = w - dx;
    if (hy === 1) top = -dy;
    if (hy === -1) bottom = h - dy;
  }
  let nw = right - left;
  let nh = bottom - top;
  if (opts.keepRatio && w > 0 && h > 0) {
    const sx = nw / w;
    const sy = nh / h;
    let k: number;
    if (hx === 0) k = Math.abs(sy);
    else if (hy === 0) k = Math.abs(sx);
    else k = Math.max(Math.abs(sx), Math.abs(sy));
    const signX = hx === 0 ? 1 : Math.sign(sx) || 1;
    const signY = hy === 0 ? 1 : Math.sign(sy) || 1;
    nw = w * k * signX;
    nh = h * k * signY;
    // re-anchor
    const cx = w / 2;
    const cy = h / 2;
    if (opts.fromCenter || hx === 0) {
      left = cx - nw / 2;
      right = cx + nw / 2;
    } else if (hx === 1) right = left + nw;
    else left = right - nw;
    if (opts.fromCenter || hy === 0) {
      top = cy - nh / 2;
      bottom = cy + nh / 2;
    } else if (hy === 1) bottom = top + nh;
    else top = bottom - nh;
  }
  nw = right - left;
  nh = bottom - top;
  const flipW = nw < 0;
  const flipH = nh < 0;
  const aw = Math.max(min, Math.abs(nw));
  const ah = Math.max(min, Math.abs(nh));
  const centerLocal = { x: (left + right) / 2, y: (top + bottom) / 2 };
  const c = apply(L, centerLocal);
  return {
    x: round(c.x - aw / 2),
    y: round(c.y - ah / 2),
    width: round(aw),
    height: round(ah),
    rotation: box.rotation,
    flipX: box.flipX !== flipW,
    flipY: box.flipY !== flipH,
  };
}

/** Axis-aligned resize of a page-space rect (multi-selection bounding box). */
export function resizeRect(rect: Rect, handle: Handle, start: Point, pointer: Point, opts: ResizeOptions = {}): {
  rect: Rect;
  flipX: boolean;
  flipY: boolean;
} {
  const b = resizeBox(
    { ...rect, rotation: 0, flipX: false, flipY: false },
    [1, 0, 0, 1, 0, 0],
    handle,
    start,
    pointer,
    opts,
  );
  return { rect: { x: b.x, y: b.y, width: b.width, height: b.height }, flipX: b.flipX, flipY: b.flipY };
}

/** Maps page rect `from` onto `to` (negative scale when flipped). */
export function rectToRectMatrix(from: Rect, to: Rect, flipX = false, flipY = false): Matrix {
  const sx = (from.width ? to.width / from.width : 1) * (flipX ? -1 : 1);
  const sy = (from.height ? to.height / from.height : 1) * (flipY ? -1 : 1);
  const tx = flipX ? to.x + to.width : to.x;
  const ty = flipY ? to.y + to.height : to.y;
  return [sx, 0, 0, sy, tx - from.x * sx, ty - from.y * sy];
}

/**
 * Re-expresses a (possibly skewed) box mapping as an un-skewed world matrix + size: the box's
 * x axis keeps its direction and length; height preserves area.
 */
export function orthonormalize(M: Matrix, w: number, h: number): { world: Matrix; width: number; height: number } {
  const X = { x: M[0] * w, y: M[1] * w };
  const Y = { x: M[2] * h, y: M[3] * h };
  const lx = Math.hypot(X.x, X.y);
  if (lx < 1e-9) {
    const ly = Math.hypot(Y.x, Y.y);
    return { world: [1, 0, 0, 1, M[4], M[5]], width: 0, height: ly };
  }
  const a = X.x / lx;
  const b = X.y / lx;
  const cross = X.x * Y.y - X.y * Y.x;
  const sgn = cross < 0 ? -1 : 1;
  const height = Math.abs(cross) / lx;
  return { world: [a, b, -b * sgn, a * sgn, M[4], M[5]], width: lx, height };
}

export type NodePatch = Partial<Pick<SceneNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'flipX' | 'flipY' | 'strokeWidth' | 'textStyle' | 'cornerRadius' | 'cornerRadii'>>;

export interface TransformItem {
  node: SceneNode;
  /** World matrix at gesture start. */
  world: Matrix;
}

/** Snapshot of nodes (and optionally their whole subtrees) for a transform gesture, top-down. */
export function snapshotItems(doc: FacetDoc, ids: readonly string[], withDescendants: (n: SceneNode) => boolean = () => false): TransformItem[] {
  const out: TransformItem[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) return;
    const n = doc.getNode(id);
    if (!n) return;
    seen.add(id);
    out.push({ node: n, world: doc.getWorldMatrix(id) });
  };
  for (const id of ids) {
    add(id);
    const n = doc.getNode(id);
    if (n && withDescendants(n)) for (const d of doc.getDescendantIds(id)) add(d);
  }
  return out;
}

/**
 * Patches (parent-relative) after applying page-space transform `T` to snapshot items. Items must
 * be ordered top-down; an item whose parent is also an item is converted against the parent's new
 * matrix, which is how group children scale with their group. Other parents use `parentWorld`.
 */
export function applyWorldTransform(
  items: readonly TransformItem[],
  T: Matrix,
  parentWorld: (parentId: string) => Matrix,
  opts: { scaleStyles?: number } = {},
): Map<string, NodePatch> {
  const newWorld = new Map<string, Matrix>();
  const patches = new Map<string, NodePatch>();
  for (const { node: n, world: W } of items) {
    const { world, width, height } = orthonormalize(multiply(T, W), n.width, n.height);
    newWorld.set(n.id, world);
    const w = round(width);
    const h = n.type === 'line' ? 0 : round(height);
    const parentNew = (n.parentId && newWorld.get(n.parentId)) || parentWorld(n.parentId!);
    const p: NodePatch = { width: w, height: h, ...transformFromWorld(world, parentNew, w, h, n.flipY && !n.flipX) };
    if (opts.scaleStyles && opts.scaleStyles !== 1) {
      const k = opts.scaleStyles;
      if (n.strokeWidth) p.strokeWidth = round(n.strokeWidth * k);
      if (n.cornerRadius) p.cornerRadius = round(n.cornerRadius * k);
      if (n.cornerRadii) p.cornerRadii = n.cornerRadii.map((r) => round(r * k)) as [number, number, number, number];
      if (n.textStyle) {
        p.textStyle = {
          ...n.textStyle,
          fontSize: round(n.textStyle.fontSize * k),
          lineHeight: round(n.textStyle.lineHeight * k),
          letterSpacing: round(n.textStyle.letterSpacing * k),
        };
      }
    }
    patches.set(n.id, p);
  }
  return patches;
}

/** Rotation about a page point. */
export function rotationAbout(c: Point, degrees: number): Matrix {
  return multiply(translate(c.x, c.y), multiply(rotate(degrees), translate(-c.x, -c.y)));
}

export function angleDeg(c: Point, p: Point): number {
  return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI;
}

export function snapAngle(deg: number, step = 15): number {
  return Math.round(deg / step) * step;
}

/** Converts a page-space delta into a node's parent space (handles rotated/flipped parents). */
export function deltaToParent(parentWorld: Matrix, d: Point): Point {
  const inv = invert(parentWorld);
  return { x: inv[0] * d.x + inv[2] * d.y, y: inv[1] * d.x + inv[3] * d.y };
}

/** Moves `id` under `newParentId` keeping its on-page position, rotation and size. */
export function reparentKeepWorld(doc: FacetDoc, id: string, newParentId: string, beforeId?: string | null): void {
  const n = doc.getNode(id);
  if (!n || id === newParentId || doc.isAncestor(id, newParentId)) return;
  const world = doc.getWorldMatrix(id);
  doc.transact(() => {
    if (n.parentId !== newParentId || beforeId !== undefined) doc.moveNode(id, newParentId, beforeId ?? null);
    const t = transformFromWorld(world, doc.getWorldMatrix(newParentId), n.width, n.height, n.flipY && !n.flipX);
    doc.updateNode(id, t);
  });
}

/**
 * Applies frame constraints to children after a frame changes size from (w0,h0) to (w1,h1).
 * Children of auto-layout frames are left to the layout engine.
 */
export function constraintPatches(
  frame: SceneNode,
  children: readonly SceneNode[],
  w0: number,
  h0: number,
  w1: number,
  h1: number,
): Map<string, NodePatch> {
  const out = new Map<string, NodePatch>();
  if (!FRAME_LIKE_TYPES.has(frame.type)) return out;
  if (frame.layout && frame.layout.mode !== 'none') return out;
  const dw = w1 - w0;
  const dh = h1 - h0;
  if (!dw && !dh) return out;
  for (const c of children) {
    const p: NodePatch = {};
    const ch = c.constraints?.horizontal ?? 'left';
    const cv = c.constraints?.vertical ?? 'top';
    if (ch === 'right') p.x = c.x + dw;
    else if (ch === 'center') p.x = c.x + dw / 2;
    else if (ch === 'left-right') p.width = Math.max(0.01, c.width + dw);
    else if (ch === 'scale' && w0) {
      p.x = (c.x * w1) / w0;
      p.width = (c.width * w1) / w0;
    }
    if (cv === 'bottom') p.y = c.y + dh;
    else if (cv === 'center') p.y = c.y + dh / 2;
    else if (cv === 'top-bottom') p.height = Math.max(0.01, c.height + dh);
    else if (cv === 'scale' && h0) {
      p.y = (c.y * h1) / h0;
      p.height = (c.height * h1) / h0;
    }
    if (Object.keys(p).length) out.set(c.id, p);
  }
  return out;
}
