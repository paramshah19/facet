// Selection rules (which node a click selects, marquee selection, bounds). Pure, unit tested.
import {
  FRAME_LIKE_TYPES,
  rectContains,
  rectsIntersect,
  transformRect,
  unionRects,
  type FacetDoc,
  type Rect,
  type SceneNode,
} from '@facet/shared';

/** Page-space axis-aligned bounds of a node's box. */
export function nodeBounds(doc: FacetDoc, id: string): Rect | null {
  const n = doc.getNode(id);
  if (!n || n.type === 'page' || n.type === 'document') return null;
  return transformRect(doc.getWorldMatrix(id), { x: 0, y: 0, width: n.width, height: n.height });
}

export function selectionBounds(doc: FacetDoc, ids: readonly string[]): Rect | null {
  return unionRects(ids.map((id) => nodeBounds(doc, id)).filter((r): r is Rect => !!r));
}

/** A top-level frame acts like an artboard: its direct children are selectable with one click. */
export function isArtboard(doc: FacetDoc, n: SceneNode | undefined): boolean {
  if (!n || !FRAME_LIKE_TYPES.has(n.type)) return false;
  return doc.getNode(n.parentId ?? '')?.type === 'page';
}

/**
 * Given a hit chain [top, …, deepest], picks what a plain click selects: the deepest node whose
 * parent is a "scope": the page, an artboard (top-level frame), the entered container, or the
 * parent of something already selected (so siblings inside an entered group stay one click away).
 */
export function resolveClickTarget(
  doc: FacetDoc,
  chain: readonly string[],
  ctx: { selection: readonly string[]; focusId: string | null },
): string {
  const scopes = new Set<string>();
  if (ctx.focusId) {
    scopes.add(ctx.focusId);
    for (const a of doc.getAncestors(ctx.focusId)) scopes.add(a.id);
  }
  for (const id of ctx.selection) {
    const n = doc.getNode(id);
    if (!n?.parentId) continue;
    scopes.add(n.parentId);
    for (const a of doc.getAncestors(n.parentId)) scopes.add(a.id);
  }
  let best = chain[0];
  for (let i = 1; i < chain.length; i++) {
    const parentId = chain[i - 1];
    if (scopes.has(parentId) || (i === 1 && isArtboard(doc, doc.getNode(parentId)))) best = chain[i];
    else break;
  }
  return best;
}

function selectable(n: SceneNode | undefined): n is SceneNode {
  return !!n && n.visible && !n.locked;
}

/**
 * Nodes selected by a marquee (page-space rect). Inside an entered/started container its direct
 * children are candidates. At page level, frames are selected when fully enclosed; otherwise their
 * intersecting children are. `deep` selects the deepest intersecting leaves.
 */
export function marqueeSelect(
  doc: FacetDoc,
  pageId: string,
  rect: Rect,
  opts: { containerId?: string | null; deep?: boolean } = {},
): string[] {
  const out: string[] = [];
  if (opts.deep) {
    const walk = (pid: string) => {
      for (const n of doc.getChildren(pid)) {
        if (!selectable(n)) continue;
        const b = nodeBounds(doc, n.id);
        if (!b || !rectsIntersect(b, rect)) continue;
        const kids = doc.getChildIds(n.id);
        if ((n.type === 'group' || n.type === 'section' || FRAME_LIKE_TYPES.has(n.type)) && kids.length && !rectContains(rect, b)) walk(n.id);
        else out.push(n.id);
      }
    };
    walk(opts.containerId ?? pageId);
    return out;
  }
  const containerId = opts.containerId ?? pageId;
  for (const n of doc.getChildren(containerId)) {
    if (!selectable(n)) continue;
    const b = nodeBounds(doc, n.id);
    if (!b || !rectsIntersect(b, rect)) continue;
    if (containerId === pageId && (FRAME_LIKE_TYPES.has(n.type) || n.type === 'section') && !rectContains(rect, b)) {
      const kids = doc.getChildren(n.id).filter((k) => {
        if (!selectable(k)) return false;
        const kb = nodeBounds(doc, k.id);
        return !!kb && rectsIntersect(kb, rect);
      });
      out.push(...kids.map((k) => k.id));
      continue;
    }
    out.push(n.id);
  }
  return out;
}

/** Removes ids whose ancestor is also in the list, and ids that no longer exist. */
export function topLevelIds(doc: FacetDoc, ids: readonly string[]): string[] {
  const set = new Set(ids.filter((id) => doc.has(id)));
  return [...set].filter((id) => !doc.getAncestors(id).some((a) => set.has(a.id)));
}

/** Sort ids in document (paint) order, back → front, depth-first. */
export function sortByDocumentOrder(doc: FacetDoc, ids: readonly string[]): string[] {
  const pos = new Map<string, string>();
  const key = (id: string): string => {
    const hit = pos.get(id);
    if (hit) return hit;
    const n = doc.getNode(id);
    const k = n?.parentId ? key(n.parentId) + '/' + n.index : '';
    pos.set(id, k);
    return k;
  };
  return [...ids].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}
