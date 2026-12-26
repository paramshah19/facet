// Auto layout engine (design-tools workstream). Pure functions: read a FacetDoc, return patches.
// Model: an auto-layout frame (frame/component/instance with layout.mode !== 'none') stacks its
// visible, non-absolute children along the main axis. Nested auto-layout frames are measured
// bottom-up (hug sizes) and then re-flowed top-down when the parent changes their size (fill/stretch).
import {
  FRAME_LIKE_TYPES,
  localMatrix,
  transformRect,
  type AutoLayout,
  type FacetDoc,
  type SceneNode,
  type SizingMode,
} from '@facet/shared';

export interface NodePatch {
  id: string;
  patch: Partial<SceneNode>;
}

export function isAutoLayoutFrame(n: SceneNode | undefined): boolean {
  return !!n && FRAME_LIKE_TYPES.has(n.type) && !!n.layout && n.layout.mode !== 'none';
}

/** True when the child takes part in its auto-layout parent's flow. */
export function isFlowChild(n: SceneNode): boolean {
  return n.visible !== false && n.layoutPositioning !== 'absolute';
}

const round = (v: number) => Math.round(v * 100) / 100;
const EPS = 1e-6;

interface Box {
  w: number;
  h: number;
  /** Offset of the rotated bounding box's top-left from the node's x/y. */
  dx: number;
  dy: number;
}

function boxOf(n: SceneNode): Box {
  if (!n.rotation) return { w: n.width, h: n.height, dx: 0, dy: 0 };
  const r = transformRect(localMatrix({ ...n, x: 0, y: 0 }), { x: 0, y: 0, width: n.width, height: n.height });
  return { w: r.width, h: r.height, dx: r.x, dy: r.y };
}

interface Forced {
  w?: boolean;
  h?: boolean;
}

/**
 * Computes the patches that bring `frameId` (and every nested auto-layout frame in its flow) in
 * line with its auto-layout settings. Returns only values that differ from the document.
 */
export function computeAutoLayout(doc: FacetDoc, frameId: string): NodePatch[] {
  const overlay = new Map<string, Partial<SceneNode>>();
  const get = (id: string): SceneNode => {
    const n = doc.getNode(id)!;
    const o = overlay.get(id);
    return o ? { ...n, ...o } : n;
  };
  const set = (id: string, patch: Partial<SceneNode>) => overlay.set(id, { ...overlay.get(id), ...patch });

  const layout = (id: string, forced: Forced, depth: number) => {
    const f = get(id);
    if (!isAutoLayoutFrame(f) || depth > 64) return;
    const L = f.layout as AutoLayout;
    const horiz = L.mode === 'horizontal';
    const childIds = doc.getChildIds(id).filter((cid) => isFlowChild(get(cid)));

    // bottom-up: nested auto-layout children settle their own (hug) size first
    for (const cid of childIds) if (isAutoLayoutFrame(get(cid))) layout(cid, {}, depth + 1);
    const kids = childIds.map(get);

    const sizing = (n: SceneNode, axis: 'h' | 'v'): SizingMode => (axis === 'h' ? n.sizingH : n.sizingV) ?? 'fixed';
    const mainAxis = horiz ? 'h' : 'v';
    const crossAxis = horiz ? 'v' : 'h';
    const mainHug = sizing(f, mainAxis) === 'hug' && !(horiz ? forced.w : forced.h);
    const crossHug = sizing(f, crossAxis) === 'hug' && !(horiz ? forced.h : forced.w);
    const padMainStart = horiz ? L.paddingLeft : L.paddingTop;
    const padMainEnd = horiz ? L.paddingRight : L.paddingBottom;
    const padCrossStart = horiz ? L.paddingTop : L.paddingLeft;
    const padCrossEnd = horiz ? L.paddingBottom : L.paddingRight;
    const padMain = padMainStart + padMainEnd;
    const padCross = padCrossStart + padCrossEnd;

    const boxes = kids.map(boxOf);
    const mainOf = (b: Box) => (horiz ? b.w : b.h);
    const crossOf = (b: Box) => (horiz ? b.h : b.w);
    const wrap = L.wrap && !mainHug;
    const fillMain = (n: SceneNode) =>
      !mainHug && !wrap && !n.rotation && (n.layoutGrow === 1 || sizing(n, mainAxis) === 'fill');
    const fillCross = (n: SceneNode) =>
      !n.rotation && (L.align === 'stretch' || n.layoutAlignSelf === 'stretch' || sizing(n, crossAxis) === 'fill');

    let frameMain = horiz ? f.width : f.height;
    let frameCross = horiz ? f.height : f.width;
    const innerMain = Math.max(0, frameMain - padMain);

    // split into lines
    const lines: number[][] = [];
    if (wrap) {
      let cur: number[] = [];
      let used = 0;
      kids.forEach((_, i) => {
        const m = mainOf(boxes[i]);
        const next = cur.length ? used + L.gap + m : m;
        if (cur.length && next > innerMain + EPS) {
          lines.push(cur);
          cur = [i];
          used = m;
        } else {
          cur.push(i);
          used = next;
        }
      });
      if (cur.length) lines.push(cur);
    } else if (kids.length) {
      lines.push(kids.map((_, i) => i));
    }

    // main sizes
    const mainSize = boxes.map(mainOf);
    for (const line of lines) {
      const fills = line.filter((i) => fillMain(kids[i]));
      if (!fills.length) continue;
      const fixed = line.filter((i) => !fillMain(kids[i])).reduce((s, i) => s + mainSize[i], 0);
      const free = innerMain - fixed - L.gap * (line.length - 1);
      const each = Math.max(0, free / fills.length);
      for (const i of fills) mainSize[i] = each;
    }
    const lineMain = lines.map((line) => line.reduce((s, i) => s + mainSize[i], 0) + L.gap * Math.max(0, line.length - 1));
    const lineCross = lines.map((line) => {
      const fixed = line.filter((i) => !fillCross(kids[i]));
      const src = fixed.length ? fixed : line;
      return src.reduce((m, i) => Math.max(m, crossOf(boxes[i])), 0);
    });

    if (mainHug) frameMain = (lineMain.length ? Math.max(...lineMain) : 0) + padMain;
    if (crossHug) {
      frameCross = lineCross.reduce((s, c) => s + c, 0) + L.gap * Math.max(0, lines.length - 1) + padCross;
    }
    const innerCross = Math.max(0, frameCross - padCross);
    const finalInnerMain = Math.max(0, frameMain - padMain);

    if (mainHug || crossHug) {
      const patch: Partial<SceneNode> = {};
      const w = horiz ? frameMain : frameCross;
      const h = horiz ? frameCross : frameMain;
      if ((horiz ? mainHug : crossHug) && Math.abs(w - f.width) > EPS) patch.width = round(w);
      if ((horiz ? crossHug : mainHug) && Math.abs(h - f.height) > EPS) patch.height = round(h);
      if (Object.keys(patch).length) set(id, patch);
    }

    // place
    let crossCursor = padCrossStart;
    lines.forEach((line, li) => {
      const extent = wrap ? lineCross[li] : innerCross;
      const sum = line.reduce((s, i) => s + mainSize[i], 0);
      let gap = L.gap;
      let pos = padMainStart;
      const free = finalInnerMain - lineMain[li];
      if (!mainHug) {
        if (L.justify === 'center') pos += free / 2;
        else if (L.justify === 'end') pos += free;
        else if (L.justify === 'space-between' && line.length > 1) gap = (finalInnerMain - sum) / (line.length - 1);
      }
      for (const i of line) {
        const k = kids[i];
        const b = boxes[i];
        const stretch = fillCross(k);
        const cSize = stretch ? extent : crossOf(b);
        let cPos = crossCursor;
        if (!stretch) {
          if (L.align === 'center') cPos += (extent - cSize) / 2;
          else if (L.align === 'end') cPos += extent - cSize;
        }
        const patch: Partial<SceneNode> = {};
        const mSize = mainSize[i];
        const newW = horiz ? mSize : cSize;
        const newH = horiz ? cSize : mSize;
        const resizedW = !k.rotation && Math.abs(newW - k.width) > EPS;
        const resizedH = !k.rotation && Math.abs(newH - k.height) > EPS;
        if (resizedW) patch.width = round(newW);
        if (resizedH) patch.height = round(newH);
        const px = horiz ? pos : cPos;
        const py = horiz ? cPos : pos;
        patch.x = round(px - b.dx);
        patch.y = round(py - b.dy);
        if (k.type === 'text') {
          const widthDriven = horiz ? fillMain(k) : stretch;
          const heightDriven = horiz ? stretch : fillMain(k);
          if (heightDriven && k.textAutoResize !== 'none') patch.textAutoResize = 'none';
          else if (widthDriven && k.textAutoResize === 'width') patch.textAutoResize = 'height';
        }
        set(k.id, patch);
        // top-down: a nested auto-layout frame whose size we just dictated must re-flow
        if (isAutoLayoutFrame(k)) {
          const fw = horiz ? fillMain(k) : stretch;
          const fh = horiz ? stretch : fillMain(k);
          if (resizedW || resizedH || fw || fh) layout(k.id, { w: fw, h: fh }, depth + 1);
        }
        pos += mSize + gap;
      }
      crossCursor += lineCross[li] + L.gap;
    });
  };

  layout(frameId, {}, 0);
  return diffPatches(doc, overlay);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < EPS;
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function diffPatches(doc: FacetDoc, overlay: Map<string, Partial<SceneNode>>): NodePatch[] {
  const out: NodePatch[] = [];
  for (const [id, p] of overlay) {
    const n = doc.getNode(id);
    if (!n) continue;
    const patch: Partial<SceneNode> = {};
    for (const [k, v] of Object.entries(p)) {
      if (!sameValue((n as unknown as Record<string, unknown>)[k], v)) (patch as Record<string, unknown>)[k] = v;
    }
    if (Object.keys(patch).length) out.push({ id, patch });
  }
  return out;
}

export function applyPatches(doc: FacetDoc, patches: NodePatch[]): void {
  if (!patches.length) return;
  doc.transact(() => {
    for (const { id, patch } of patches) doc.updateNode(id, patch);
  });
}

/**
 * Auto-layout frames that must re-flow after `changedIds` changed: each changed node's own frame
 * plus its auto-layout ancestor chain, reduced to "segment roots" (frames whose parent does not
 * flow them), since computeAutoLayout recurses into nested flow frames itself.
 */
export function layoutRootsFor(doc: FacetDoc, changedIds: Iterable<string>, extraParents: Iterable<string> = []): string[] {
  const roots = new Set<string>();
  const consider = (id: string) => {
    const start = doc.getNode(id);
    if (!start) return;
    let cur: SceneNode = start;
    let root: string | null = isAutoLayoutFrame(cur) ? cur.id : null;
    let first = true;
    for (;;) {
      const parent: SceneNode | undefined = cur.parentId ? doc.getNode(cur.parentId) : undefined;
      // the changed node's own parent always re-flows (e.g. it was hidden or made absolute);
      // further up, only while the chain stays inside auto-layout flow
      if (!parent || !isAutoLayoutFrame(parent) || (!first && !isFlowChild(cur))) break;
      root = parent.id;
      cur = parent;
      first = false;
    }
    if (root) roots.add(root);
  };
  for (const id of changedIds) consider(id);
  // former parents of removed/reparented nodes re-flow too
  for (const id of extraParents) consider(id);
  return [...roots];
}

/** Runs auto layout for every affected frame and returns all patches (applied in order to an overlay-free doc). */
export function relayout(doc: FacetDoc, changedIds: Iterable<string>, extraParents: Iterable<string> = []): NodePatch[] {
  const all: NodePatch[] = [];
  for (const root of layoutRootsFor(doc, changedIds, extraParents)) all.push(...computeAutoLayout(doc, root));
  return all;
}

/**
 * When a flow child of an auto-layout frame was moved by the user, returns the sibling it should be
 * placed behind (doc.moveNode's `beforeId`) so its order matches its position along the main axis.
 * Returns `undefined` when the order is already right.
 */
export function reorderTarget(doc: FacetDoc, childId: string): { beforeId: string | null } | undefined {
  const child = doc.getNode(childId);
  if (!child?.parentId) return undefined;
  const frame = doc.getNode(child.parentId);
  if (!isAutoLayoutFrame(frame) || !isFlowChild(child)) return undefined;
  const horiz = frame!.layout!.mode === 'horizontal';
  const center = (n: SceneNode) => {
    const b = boxOf(n);
    return horiz ? n.x + b.dx + b.w / 2 : n.y + b.dy + b.h / 2;
  };
  const sibs = doc.getChildIds(frame!.id);
  const flow = sibs.filter((id) => id !== childId && isFlowChild(doc.getNode(id)!));
  const c = center(child);
  let target = flow.findIndex((id) => center(doc.getNode(id)!) > c);
  if (target < 0) target = flow.length;
  const currentFlow = sibs.filter((id) => isFlowChild(doc.getNode(id)!));
  if (currentFlow.indexOf(childId) === target) return undefined;
  if (target < flow.length) return { beforeId: flow[target] };
  // after the last flow sibling: directly behind whatever sibling follows it
  const others = sibs.filter((id) => id !== childId);
  const after = others[others.indexOf(flow[flow.length - 1]) + 1];
  return { beforeId: after ?? null };
}
