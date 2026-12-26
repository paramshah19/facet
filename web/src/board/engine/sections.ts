// Section geometry (title tab) and capture rules.
import { apply, invert, rectContains, transformRect, type FacetDoc, type Point, type Rect, type SceneNode } from '@facet/shared';
import { measureRun } from '../../editor/engine/text';

export const TAB_FONT_SIZE = 18;
export const TAB_HEIGHT = 26;
export const TAB_GAP = 7;
export const TAB_PAD = 10;

/** Title tab rectangle in the section's local coordinates (above the top-left corner). */
export function sectionTabRect(n: Pick<SceneNode, 'name' | 'width'>): Rect {
  const w = measureRun(n.name || 'Section', { fontFamily: 'Inter Variable', fontSize: TAB_FONT_SIZE, fontWeight: 600, italic: false, lineHeight: 0, letterSpacing: 0, textAlign: 'left', verticalAlign: 'top', textDecoration: 'none', textCase: 'none' });
  return { x: 0, y: -(TAB_HEIGHT + TAB_GAP), width: Math.min(Math.max(w + TAB_PAD * 2, 40), Math.max(40, n.width)), height: TAB_HEIGHT };
}

/** Local-space hit test for a section's own pickable parts: the tab and a band along its border. */
export function hitSectionEdge(n: SceneNode, p: Point, tol: number): boolean {
  const t = sectionTabRect(n);
  if (p.x >= t.x - tol && p.x <= t.x + t.width + tol && p.y >= t.y - tol && p.y <= t.y + t.height + tol) return true;
  const band = tol + 3;
  const inOuter = p.x >= -band && p.y >= -band && p.x <= n.width + band && p.y <= n.height + band;
  const inInner = p.x > band && p.y > band && p.x < n.width - band && p.y < n.height - band;
  return inOuter && !inInner;
}

export function isSectionable(n: SceneNode | undefined): n is SceneNode {
  return !!n && (n.type === 'shape' || n.type === 'sticky' || n.type === 'text' || n.type === 'vector');
}

/** Page-space bounds of a node. */
export function worldBounds(doc: FacetDoc, id: string): Rect | null {
  const n = doc.getNode(id);
  if (!n) return null;
  return transformRect(doc.getWorldMatrix(id), { x: 0, y: 0, width: n.width, height: n.height });
}

/** Topmost visible section under page point `p`, ignoring `exclude`. */
export function sectionAt(doc: FacetDoc, pageId: string, p: Point, exclude?: ReadonlySet<string>): string | null {
  const kids = doc.getChildIds(pageId);
  for (let i = kids.length - 1; i >= 0; i--) {
    const n = doc.getNode(kids[i]);
    if (!n || n.type !== 'section' || !n.visible || n.locked || exclude?.has(n.id)) continue;
    const l = apply(invert(doc.getWorldMatrix(n.id)), p);
    if (l.x >= 0 && l.y >= 0 && l.x <= n.width && l.y <= n.height) return n.id;
  }
  return null;
}

/** Page-level nodes fully inside the section's box (they become its children). */
export function nodesInsideSection(doc: FacetDoc, sectionId: string): string[] {
  const sec = doc.getNode(sectionId);
  if (!sec?.parentId) return [];
  const box = worldBounds(doc, sectionId)!;
  const out: string[] = [];
  for (const k of doc.getChildren(sec.parentId)) {
    if (k.id === sectionId || !k.visible || k.locked || !isSectionable(k)) continue;
    const b = worldBounds(doc, k.id);
    if (b && rectContains(box, b)) out.push(k.id);
  }
  return out;
}
