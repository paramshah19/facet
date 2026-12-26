import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { FacetDoc } from './doc';
import { keyBetween, keysBetween } from './fractional';
import { apply, invert, localMatrix, multiply } from './geometry';
import { ROOT_ID } from './model';

describe('fractional keys', () => {
  it('orders keys between neighbours', () => {
    const a = keyBetween(null, null);
    const b = keyBetween(a, null);
    const c = keyBetween(a, b);
    const z = keyBetween(null, a);
    expect([z, a, c, b].slice().sort()).toEqual([z, a, c, b]);
  });

  it('survives many inserts at the same spot', () => {
    let lo: string | null = null;
    const hi = keyBetween(null, null);
    for (let i = 0; i < 200; i++) {
      const k = keyBetween(lo, hi);
      if (lo) expect(k > lo).toBe(true);
      expect(k < hi).toBe(true);
      lo = k;
    }
    const keys = keysBetween(null, null, 100);
    expect(keys.slice().sort()).toEqual(keys);
  });
});

describe('FacetDoc', () => {
  it('creates a document with one page', () => {
    const doc = FacetDoc.create();
    expect(doc.getNode(ROOT_ID)?.type).toBe('document');
    expect(doc.getPages().map((p) => p.name)).toEqual(['Page 1']);
  });

  it('creates, updates, orders and deletes nodes', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const a = doc.createNode({ type: 'rectangle', parentId: page, name: 'A' });
    const b = doc.createNode({ type: 'ellipse', parentId: page, name: 'B' });
    const c = doc.createNode({ type: 'text', parentId: page, name: 'C' }, b);
    expect(doc.getChildren(page).map((n) => n.name)).toEqual(['A', 'C', 'B']);

    doc.updateNode(a, { x: 50, fills: [{ type: 'solid', color: '#ff0000', opacity: 1, visible: true }] });
    expect(doc.getNode(a)?.x).toBe(50);

    doc.reorder(a, 'front');
    expect(doc.getChildren(page).map((n) => n.name)).toEqual(['C', 'B', 'A']);
    doc.reorder(a, 'back');
    expect(doc.getChildren(page).map((n) => n.name)).toEqual(['A', 'C', 'B']);
    doc.reorder(a, 'forward');
    expect(doc.getChildren(page).map((n) => n.name)).toEqual(['C', 'A', 'B']);
    doc.reorder(b, 'backward');
    expect(doc.getChildren(page).map((n) => n.name)).toEqual(['C', 'B', 'A']);

    doc.deleteNodes([c]);
    expect(doc.has(c)).toBe(false);
    expect(doc.getChildren(page)).toHaveLength(2);
  });

  it('deletes descendants and refuses cyclic moves', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const frame = doc.createNode({ type: 'frame', parentId: page });
    const inner = doc.createNode({ type: 'frame', parentId: frame });
    const leaf = doc.createNode({ type: 'rectangle', parentId: inner });
    doc.moveNode(frame, inner);
    expect(doc.getNode(frame)?.parentId).toBe(page);
    doc.deleteNodes([frame]);
    expect(doc.has(inner) || doc.has(leaf)).toBe(false);
  });

  it('moves several nodes in one transaction keeping order', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const f = doc.createNode({ type: 'frame', parentId: page });
    const ids = ['1', '2', '3'].map((n) => doc.createNode({ type: 'rectangle', parentId: page, name: n }));
    doc.transact(() => ids.forEach((id) => doc.moveNode(id, f)));
    expect(doc.getChildren(f).map((n) => n.name)).toEqual(['1', '2', '3']);
  });

  it('undoes and redoes local edits as single steps', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const id = doc.createNode({ type: 'rectangle', parentId: page });
    doc.stopCapturing();
    doc.transact(() => {
      doc.updateNode(id, { x: 10 });
      doc.updateNode(id, { y: 20 });
    });
    doc.stopCapturing();
    doc.undo();
    expect(doc.getNode(id)).toMatchObject({ x: 0, y: 0 });
    doc.redo();
    expect(doc.getNode(id)).toMatchObject({ x: 10, y: 20 });
    doc.undo();
    doc.undo();
    expect(doc.has(id)).toBe(false);
  });

  it('round-trips through binary state and JSON', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    doc.createNode({ type: 'text', parentId: page, characters: 'Hello' });
    const copy = FacetDoc.fromState(doc.encodeState());
    expect(copy.toJSON()).toEqual(doc.toJSON());
    const fromJson = FacetDoc.fromJSON(doc.toJSON());
    expect(fromJson.toJSON().nodes).toEqual(doc.toJSON().nodes);
  });

  it('converges when two replicas edit concurrently', () => {
    const a = FacetDoc.create();
    const b = FacetDoc.fromState(a.encodeState());
    const page = a.getPages()[0].id;
    const r = a.createNode({ type: 'rectangle', parentId: page });
    b.applyUpdate(Y.encodeStateAsUpdate(a.ydoc));
    a.updateNode(r, { x: 5 });
    b.updateNode(r, { y: 7 });
    b.createNode({ type: 'ellipse', parentId: page });
    a.applyUpdate(Y.encodeStateAsUpdate(b.ydoc));
    b.applyUpdate(Y.encodeStateAsUpdate(a.ydoc));
    expect(a.toJSON()).toEqual(b.toJSON());
    expect(a.getNode(r)).toMatchObject({ x: 5, y: 7 });
    // remote edits are not undoable locally
    b.undo();
    expect(b.getNode(r)?.x).toBe(5);
  });

  it('notifies subscribers with changed ids', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const seen: string[][] = [];
    doc.subscribe((c) => seen.push([...c.changedIds]));
    const id = doc.createNode({ type: 'rectangle', parentId: page });
    doc.updateNode(id, { x: 1 });
    doc.updateNode(id, { x: 1 }); // no-op, no event
    expect(seen).toEqual([[id], [id]]);
  });

  it('copies subtrees with fresh ids', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const f = doc.createNode({ type: 'frame', parentId: page, name: 'F' });
    doc.createNode({ type: 'rectangle', parentId: f, name: 'R1' });
    doc.createNode({ type: 'rectangle', parentId: f, name: 'R2' });
    const payload = doc.serializeSubtrees([f]);
    const { roots } = doc.insertSubtrees(payload, page, null, (n, _o, root) => (root ? { ...n, x: n.x + 10 } : n));
    expect(roots).toHaveLength(1);
    expect(roots[0]).not.toBe(f);
    expect(doc.getNode(roots[0])?.x).toBe(10);
    expect(doc.getChildren(roots[0]).map((n) => n.name)).toEqual(['R1', 'R2']);
  });
});

describe('geometry', () => {
  it('rotates around the center and inverts', () => {
    const m = localMatrix({ x: 10, y: 10, width: 100, height: 50, rotation: 90, flipX: false, flipY: false });
    const center = apply(m, { x: 50, y: 25 });
    expect(center.x).toBeCloseTo(60);
    expect(center.y).toBeCloseTo(35);
    const back = apply(multiply(invert(m), m), { x: 3, y: 4 });
    expect(back.x).toBeCloseTo(3);
    expect(back.y).toBeCloseTo(4);
  });
});
