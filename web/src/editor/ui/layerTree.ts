// Pure helpers for the layers panel: row flattening, range selection and drag-drop targets.
import { FRAME_LIKE_TYPES, type FacetDoc } from '@facet/shared';

export interface LayerRow {
  id: string;
  depth: number;
  hasChildren: boolean;
}

/** Rows top to bottom (front-most first). Children are listed only when their parent is expanded. */
export function flattenLayers(doc: FacetDoc, pageId: string, expanded: ReadonlySet<string>): LayerRow[] {
  const rows: LayerRow[] = [];
  const walk = (parentId: string, depth: number) => {
    const ids = doc.getChildIds(parentId);
    for (let i = ids.length - 1; i >= 0; i--) {
      const id = ids[i];
      const kids = doc.getChildIds(id);
      rows.push({ id, depth, hasChildren: kids.length > 0 });
      if (kids.length && expanded.has(id)) walk(id, depth + 1);
    }
  };
  walk(pageId, 0);
  return rows;
}

/** Ids between two rows, inclusive (shift-click). Falls back to just `to` when `from` is hidden. */
export function rangeBetween(rows: readonly LayerRow[], from: string | null, to: string): string[] {
  const a = rows.findIndex((r) => r.id === from);
  const b = rows.findIndex((r) => r.id === to);
  if (b < 0) return [];
  if (a < 0) return [to];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return rows.slice(lo, hi + 1).map((r) => r.id);
}

/** Ancestors of `id` up to (not including) the page: the layers that must be expanded to show it. */
export function ancestorsToExpand(doc: FacetDoc, id: string): string[] {
  const out: string[] = [];
  let p = doc.getParent(id);
  while (p && p.type !== 'page' && p.type !== 'document') {
    out.push(p.id);
    p = doc.getParent(p.id);
  }
  return out;
}

export type DropZone = 'above' | 'inside' | 'below';

export interface DropPlan {
  parentId: string;
  /** Insert directly behind this sibling; null = frontmost. */
  beforeId: string | null;
}

export function canContain(doc: FacetDoc, id: string): boolean {
  const n = doc.getNode(id);
  return !!n && (FRAME_LIKE_TYPES.has(n.type) || n.type === 'group' || n.type === 'page');
}

/**
 * Where dragged layers land when dropped on row `targetId`. "Above" a row means in front of it,
 * "below" means behind it (rows list the front-most layer first). Returns null for invalid drops
 * (into itself or one of its descendants).
 */
export function planDrop(doc: FacetDoc, dragIds: readonly string[], targetId: string, zone: DropZone): DropPlan | null {
  const target = doc.getNode(targetId);
  if (!target || !target.parentId) return null;
  for (const d of dragIds) {
    if (d === targetId || doc.isAncestor(d, targetId)) return null;
  }
  if (zone === 'inside') {
    if (!canContain(doc, targetId)) return null;
    return { parentId: targetId, beforeId: null };
  }
  const parentId = target.parentId;
  if (zone === 'below') return { parentId, beforeId: targetId };
  // above: in front of target = behind the next sibling toward the front
  const sibs = doc.getChildIds(parentId);
  const i = sibs.indexOf(targetId);
  let next: string | null = null;
  for (let j = i + 1; j < sibs.length; j++) {
    if (!dragIds.includes(sibs[j])) {
      next = sibs[j];
      break;
    }
  }
  return { parentId, beforeId: next };
}

/** Drop zone from the pointer's vertical position in a row. Containers get a middle "inside" band. */
export function zoneFor(offsetY: number, height: number, container: boolean): DropZone {
  const t = offsetY / Math.max(1, height);
  if (container) return t < 0.25 ? 'above' : t > 0.75 ? 'below' : 'inside';
  return t < 0.5 ? 'above' : 'below';
}
