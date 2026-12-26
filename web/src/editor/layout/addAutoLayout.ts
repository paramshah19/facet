// "Add auto layout" (Shift+A): turn a selected frame into an auto-layout frame, or wrap the
// selection in a new auto-layout frame ordered by position.
import {
  DEFAULT_AUTO_LAYOUT,
  FRAME_LIKE_TYPES,
  localMatrix,
  transformRect,
  unionRects,
  type FacetDoc,
  type Rect,
  type SceneNode,
} from '@facet/shared';
import { applyPatches, computeAutoLayout, isAutoLayoutFrame } from './autoLayout';

function boundsInParent(n: SceneNode): Rect {
  return transformRect(localMatrix(n), { x: 0, y: 0, width: n.width, height: n.height });
}

/** Picks a direction and gap from how the nodes are currently arranged. */
export function inferStack(rects: Rect[]): { mode: 'horizontal' | 'vertical'; gap: number; order: number[] } {
  if (rects.length < 2) return { mode: 'vertical', gap: 10, order: rects.map((_, i) => i) };
  const cx = rects.map((r) => r.x + r.width / 2);
  const cy = rects.map((r) => r.y + r.height / 2);
  const spreadX = Math.max(...cx) - Math.min(...cx);
  const spreadY = Math.max(...cy) - Math.min(...cy);
  const mode = spreadX > spreadY ? 'horizontal' : 'vertical';
  const order = rects.map((_, i) => i).sort((a, b) => (mode === 'horizontal' ? cx[a] - cx[b] : cy[a] - cy[b]));
  let total = 0;
  for (let i = 1; i < order.length; i++) {
    const prev = rects[order[i - 1]];
    const cur = rects[order[i]];
    total += mode === 'horizontal' ? cur.x - (prev.x + prev.width) : cur.y - (prev.y + prev.height);
  }
  const gap = Math.max(0, Math.round(total / (order.length - 1)));
  return { mode, gap, order };
}

/**
 * Applies auto layout. Returns the id of the auto-layout frame (to select), or null when there is
 * nothing to do. Runs as a single undo step.
 */
export function addAutoLayout(doc: FacetDoc, ids: readonly string[]): string | null {
  const nodes = ids.map((id) => doc.getNode(id)).filter((n): n is SceneNode => !!n && n.type !== 'page' && n.type !== 'document');
  if (!nodes.length) return null;

  // a single frame without auto layout: switch it on in place
  if (nodes.length === 1 && FRAME_LIKE_TYPES.has(nodes[0].type) && !isAutoLayoutFrame(nodes[0])) {
    const f = nodes[0];
    const kids = doc.getChildren(f.id).filter((k) => k.visible !== false);
    const stack = inferStack(kids.map(boundsInParent));
    doc.transact(() => {
      doc.updateNode(f.id, {
        layout: { ...DEFAULT_AUTO_LAYOUT, ...(f.layout ?? {}), mode: stack.mode, gap: kids.length > 1 ? stack.gap : 10 },
        ...(kids.length ? { sizingH: 'hug' as const, sizingV: 'hug' as const } : {}),
      });
      // reorder children to match their visual order
      let before: string | null = null;
      for (let i = stack.order.length - 1; i >= 0; i--) {
        const kid = kids[stack.order[i]];
        doc.moveNode(kid.id, f.id, before);
        before = kid.id;
      }
      applyPatches(doc, computeAutoLayout(doc, f.id));
    });
    return f.id;
  }

  // wrap siblings sharing the first node's parent
  const parentId = nodes[0].parentId!;
  const sibs = nodes.filter((n) => n.parentId === parentId && !n.locked);
  if (!sibs.length) return null;
  const rects = sibs.map(boundsInParent);
  const bounds = unionRects(rects)!;
  const stack = inferStack(rects);
  const order = doc.getChildIds(parentId);
  // the new frame goes where the frontmost selected node was
  const frontmost = sibs.reduce((a, b) => (order.indexOf(a.id) > order.indexOf(b.id) ? a : b));
  const nextSibling = order[order.indexOf(frontmost.id) + 1] ?? null;
  return doc.transact(() => {
    const frameId = doc.createNode(
      {
        type: 'frame',
        parentId,
        name: 'Frame',
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        fills: [],
        clipContent: false,
        sizingH: 'hug',
        sizingV: 'hug',
        layout: {
          ...DEFAULT_AUTO_LAYOUT,
          mode: stack.mode,
          gap: stack.gap,
          paddingTop: 0,
          paddingRight: 0,
          paddingBottom: 0,
          paddingLeft: 0,
        },
      },
      nextSibling,
    );
    for (const i of stack.order) {
      const n = sibs[i];
      doc.moveNode(n.id, frameId, null);
      doc.updateNode(n.id, { x: n.x - bounds.x, y: n.y - bounds.y });
    }
    applyPatches(doc, computeAutoLayout(doc, frameId));
    return frameId;
  });
}

/** Turns auto layout off, keeping children where they are. */
export function removeAutoLayout(doc: FacetDoc, frameId: string): void {
  const f = doc.getNode(frameId);
  if (!f?.layout) return;
  doc.updateNode(frameId, { layout: { ...f.layout, mode: 'none' }, sizingH: 'fixed', sizingV: 'fixed' });
}
