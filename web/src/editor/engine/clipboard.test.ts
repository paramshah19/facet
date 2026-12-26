import { describe, expect, it } from 'vitest';
import { FacetDoc, apply } from '@facet/shared';
import { buildClipboardData, centerOffset, decodeClipboard, encodeClipboard, pasteClipboardData, toLocal } from './clipboard';
import { normalizeGroup, ungroup, wrapNodes } from './groups';

function setup() {
  const doc = FacetDoc.create();
  const page = doc.getPages()[0].id;
  return { doc, page };
}

describe('clipboard', () => {
  it('round trips nodes through JSON and keeps their page position', () => {
    const { doc, page } = setup();
    const frame = doc.createNode({ type: 'frame', parentId: page, x: 100, y: 100, width: 200, height: 200 });
    const rect = doc.createNode({ type: 'rectangle', parentId: frame, name: 'Box', x: 20, y: 30, width: 40, height: 50 });
    const data = buildClipboardData(doc, [rect])!;
    expect(data.bounds).toEqual({ x: 120, y: 130, width: 40, height: 50 });
    const text = encodeClipboard(data);
    const back = decodeClipboard(text)!;
    expect(back.payload.roots).toHaveLength(1);

    // paste to the page: page position preserved
    const [pasted] = pasteClipboardData(doc, back, page);
    const n = doc.getNode(pasted)!;
    expect(n.parentId).toBe(page);
    expect([n.x, n.y, n.name]).toEqual([120, 130, 'Box']);
    expect(pasted).not.toBe(rect);
  });

  it('paste into another frame converts coordinates', () => {
    const { doc, page } = setup();
    const a = doc.createNode({ type: 'frame', parentId: page, x: 0, y: 0, width: 100, height: 100 });
    const b = doc.createNode({ type: 'frame', parentId: page, x: 500, y: 500, width: 100, height: 100 });
    const r = doc.createNode({ type: 'rectangle', parentId: a, x: 10, y: 10, width: 20, height: 20 });
    const data = buildClipboardData(doc, [r])!;
    const [p] = pasteClipboardData(doc, data, b, { x: 500, y: 500 });
    const n = doc.getNode(p)!;
    expect(n.parentId).toBe(b);
    expect([n.x, n.y]).toEqual([10, 10]);
  });

  it('copies whole subtrees and ignores selected descendants of selected nodes', () => {
    const { doc, page } = setup();
    const f = doc.createNode({ type: 'frame', parentId: page });
    const k = doc.createNode({ type: 'rectangle', parentId: f });
    const data = buildClipboardData(doc, [f, k])!;
    expect(data.payload.roots).toEqual([f]);
    const roots = pasteClipboardData(doc, data, page);
    expect(doc.getChildIds(roots[0])).toHaveLength(1);
  });

  it('rejects foreign clipboard text', () => {
    expect(decodeClipboard('hello')).toBeNull();
    expect(decodeClipboard('{"facet":2}')).toBeNull();
    expect(decodeClipboard(null)).toBeNull();
  });

  it('centerOffset and toLocal', () => {
    expect(centerOffset({ x: 0, y: 0, width: 100, height: 100 }, { x: 500, y: 500 })).toEqual({ x: 450, y: 450 });
    const { doc, page } = setup();
    const f = doc.createNode({ type: 'frame', parentId: page, x: 100, y: 50, width: 10, height: 10 });
    expect(toLocal(doc, f, { x: 150, y: 80 })).toEqual({ x: 50, y: 30 });
  });
});

describe('groups', () => {
  it('wrapNodes makes the group box the union of its children without moving them', () => {
    const { doc, page } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: page, x: 10, y: 10, width: 20, height: 20 });
    const b = doc.createNode({ type: 'rectangle', parentId: page, x: 100, y: 50, width: 30, height: 30 });
    const before = [a, b].map((id) => apply(doc.getWorldMatrix(id), { x: 0, y: 0 }));
    const g = wrapNodes(doc, [a, b])!;
    const gn = doc.getNode(g)!;
    expect([gn.x, gn.y, gn.width, gn.height]).toEqual([10, 10, 120, 70]);
    expect(gn.type).toBe('group');
    expect([a, b].map((id) => apply(doc.getWorldMatrix(id), { x: 0, y: 0 }))).toEqual(before);
  });

  it('keeps group bounds in sync when a child moves', () => {
    const { doc, page } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: page, x: 0, y: 0, width: 10, height: 10 });
    const b = doc.createNode({ type: 'rectangle', parentId: page, x: 20, y: 0, width: 10, height: 10 });
    const g = wrapNodes(doc, [a, b])!;
    doc.updateNode(b, { x: 90 });
    expect(normalizeGroup(doc, g)).toBe(true);
    expect(doc.getNode(g)!.width).toBe(100);
    const w = apply(doc.getWorldMatrix(b), { x: 0, y: 0 });
    expect(w.x).toBe(90);
    // moving a child to negative space shifts the group origin, not the child's page position
    doc.updateNode(a, { x: -50 });
    normalizeGroup(doc, g);
    expect(apply(doc.getWorldMatrix(a), { x: 0, y: 0 }).x).toBe(-50);
    expect(doc.getNode(g)!.x).toBe(-50);
  });

  it('deletes empty groups', () => {
    const { doc, page } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: page });
    const g = wrapNodes(doc, [a])!;
    doc.deleteNodes([a]);
    normalizeGroup(doc, g);
    expect(doc.has(g)).toBe(false);
  });

  it('ungroup returns children to the parent at the same page position', () => {
    const { doc, page } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: page, x: 30, y: 40, width: 10, height: 10 });
    const b = doc.createNode({ type: 'rectangle', parentId: page, x: 80, y: 90, width: 10, height: 10 });
    const g = wrapNodes(doc, [a, b])!;
    const kids = ungroup(doc, g);
    expect(kids).toEqual([a, b]);
    expect(doc.has(g)).toBe(false);
    expect(doc.getNode(a)!.parentId).toBe(page);
    expect([doc.getNode(a)!.x, doc.getNode(a)!.y]).toEqual([30, 40]);
  });

  it('frame selection wraps in a frame', () => {
    const { doc, page } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: page, x: 5, y: 5, width: 10, height: 10 });
    const f = wrapNodes(doc, [a], 'frame', 'Frame 1')!;
    expect(doc.getNode(f)!.type).toBe('frame');
    expect(doc.getNode(f)!.name).toBe('Frame 1');
  });
});
