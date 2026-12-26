// Groups: create/ungroup/frame-selection and keeping a group's box equal to the union of its
// children (Figma semantics). Unit tested.
import {
  apply,
  localMatrix,
  transformRect,
  unionRects,
  type FacetDoc,
  type NodeType,
  type Rect,
} from '@facet/shared';
import { reparentKeepWorld } from './transform';
import { sortByDocumentOrder, topLevelIds } from './selection';

const EPS = 1e-4;

function childUnion(doc: FacetDoc, parentId: string): Rect | null {
  return unionRects(
    doc.getChildren(parentId).map((k) => transformRect(localMatrix(k), { x: 0, y: 0, width: k.width, height: k.height })),
  );
}

/**
 * Makes group `gid`'s box the union of its children without moving anything on the page.
 * Deletes empty groups. Returns true if something changed.
 */
export function normalizeGroup(doc: FacetDoc, gid: string): boolean {
  const g = doc.getNode(gid);
  if (!g || g.type !== 'group') return false;
  const u = childUnion(doc, gid);
  if (!u) {
    doc.deleteNodes([gid]);
    return true;
  }
  if (Math.abs(u.x) < EPS && Math.abs(u.y) < EPS && Math.abs(u.width - g.width) < EPS && Math.abs(u.height - g.height) < EPS)
    return false;
  const c = apply(localMatrix(g), { x: u.x + u.width / 2, y: u.y + u.height / 2 });
  doc.transact(() => {
    doc.updateNode(gid, { x: c.x - u.width / 2, y: c.y - u.height / 2, width: u.width, height: u.height });
    if (Math.abs(u.x) > EPS || Math.abs(u.y) > EPS)
      for (const k of doc.getChildren(gid)) doc.updateNode(k.id, { x: k.x - u.x, y: k.y - u.y });
  });
  return true;
}

/** Normalises every group that contains any of `ids` (bottom-up), or all groups when ids is null. */
export function normalizeGroupsFor(doc: FacetDoc, ids: Iterable<string> | null): boolean {
  const groups = new Set<string>();
  if (ids === null) {
    for (const n of doc.allNodes()) if (n.type === 'group') groups.add(n.id);
  } else {
    for (const id of ids) {
      let cur = doc.getNode(id);
      if (cur?.type === 'group') groups.add(cur.id);
      while (cur?.parentId) {
        const p = doc.getNode(cur.parentId);
        if (p?.type !== 'group') break;
        groups.add(p.id);
        cur = p;
      }
    }
  }
  if (!groups.size) return false;
  const depth = (id: string) => doc.getAncestors(id).length;
  const ordered = [...groups].sort((a, b) => depth(b) - depth(a));
  let changed = false;
  doc.transact(() => {
    for (const gid of ordered) changed = normalizeGroup(doc, gid) || changed;
  });
  return changed;
}

/** Wraps nodes in a new container (group or frame) under the parent of the frontmost node. */
export function wrapNodes(doc: FacetDoc, ids: readonly string[], type: NodeType = 'group', name?: string): string | null {
  const tops = sortByDocumentOrder(doc, topLevelIds(doc, ids));
  if (!tops.length) return null;
  const front = doc.getNode(tops[tops.length - 1])!;
  const parentId = front.parentId!;
  const sibs = doc.getChildIds(parentId);
  const frontIdx = sibs.indexOf(front.id);
  const beforeId = sibs[frontIdx + 1] ?? null;
  return doc.transact(() => {
    const gid = doc.createNode(
      {
        type,
        parentId,
        ...(name ? { name } : {}),
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        ...(type === 'group' ? { fills: [] } : {}),
      },
      beforeId,
    );
    for (const id of tops) reparentKeepWorld(doc, id, gid, null);
    // fit container to children, keeping them in place
    const u = childUnion(doc, gid)!;
    doc.updateNode(gid, { x: u.x, y: u.y, width: u.width, height: u.height });
    for (const k of doc.getChildren(gid)) doc.updateNode(k.id, { x: k.x - u.x, y: k.y - u.y });
    return gid;
  });
}

/** Moves a group's children to its parent (keeping their page positions) and deletes the group. */
export function ungroup(doc: FacetDoc, gid: string): string[] {
  const g = doc.getNode(gid);
  if (!g || !g.parentId || (g.type !== 'group' && g.type !== 'frame')) return [];
  const kids = [...doc.getChildIds(gid)];
  doc.transact(() => {
    for (const k of kids) reparentKeepWorld(doc, k, g.parentId!, gid);
    doc.deleteNodes([gid]);
  });
  return kids;
}
