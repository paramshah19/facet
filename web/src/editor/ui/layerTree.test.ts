import { describe, expect, it } from 'vitest';
import { FacetDoc } from '@facet/shared';
import { ancestorsToExpand, flattenLayers, planDrop, rangeBetween, zoneFor } from './layerTree';

function setup() {
  const doc = FacetDoc.create();
  const page = doc.getPages()[0].id;
  const a = doc.createNode({ type: 'rectangle', parentId: page, name: 'a' });
  const f = doc.createNode({ type: 'frame', parentId: page, name: 'f' });
  const k1 = doc.createNode({ type: 'rectangle', parentId: f, name: 'k1' });
  const k2 = doc.createNode({ type: 'rectangle', parentId: f, name: 'k2' });
  const c = doc.createNode({ type: 'rectangle', parentId: page, name: 'c' });
  return { doc, page, a, f, k1, k2, c };
}

describe('flattenLayers', () => {
  it('lists the front-most layer first and hides collapsed children', () => {
    const { doc, page, a, f, c, k1, k2 } = setup();
    expect(flattenLayers(doc, page, new Set()).map((r) => r.id)).toEqual([c, f, a]);
    const open = flattenLayers(doc, page, new Set([f]));
    expect(open.map((r) => r.id)).toEqual([c, f, k2, k1, a]);
    expect(open.map((r) => r.depth)).toEqual([0, 0, 1, 1, 0]);
    expect(open[1].hasChildren).toBe(true);
  });
  it('ancestorsToExpand', () => {
    const { doc, f, k1 } = setup();
    expect(ancestorsToExpand(doc, k1)).toEqual([f]);
    expect(ancestorsToExpand(doc, f)).toEqual([]);
  });
});

describe('rangeBetween', () => {
  it('selects inclusive ranges in either direction', () => {
    const { doc, page, f } = setup();
    const rows = flattenLayers(doc, page, new Set([f]));
    expect(rangeBetween(rows, rows[1].id, rows[3].id)).toEqual(rows.slice(1, 4).map((r) => r.id));
    expect(rangeBetween(rows, rows[3].id, rows[1].id)).toEqual(rows.slice(1, 4).map((r) => r.id));
    expect(rangeBetween(rows, null, rows[2].id)).toEqual([rows[2].id]);
  });
});

describe('planDrop', () => {
  it('drops below a row = directly behind it', () => {
    const { doc, a, c, page } = setup();
    expect(planDrop(doc, [c], a, 'below')).toEqual({ parentId: page, beforeId: a });
  });
  it('drops above a row = in front of it', () => {
    const { doc, a, c, f, page } = setup();
    // above `a` means behind the next sibling toward the front (f)
    expect(planDrop(doc, [c], a, 'above')).toEqual({ parentId: page, beforeId: f });
    // above the front-most layer = frontmost
    expect(planDrop(doc, [a], c, 'above')).toEqual({ parentId: page, beforeId: null });
  });
  it('drops inside a frame as the frontmost child', () => {
    const { doc, a, f } = setup();
    expect(planDrop(doc, [a], f, 'inside')).toEqual({ parentId: f, beforeId: null });
  });
  it('cannot drop inside a non-container', () => {
    const { doc, a, c } = setup();
    expect(planDrop(doc, [a], c, 'inside')).toBeNull();
  });
  it('cannot drop a layer into itself or its descendants', () => {
    const { doc, f, k1 } = setup();
    expect(planDrop(doc, [f], k1, 'below')).toBeNull();
    expect(planDrop(doc, [f], f, 'inside')).toBeNull();
  });
  it('skips dragged siblings when finding the neighbour in front', () => {
    const { doc, a, f, c, page } = setup();
    // drag f and c above a: the next non-dragged sibling in front of a is none -> frontmost
    expect(planDrop(doc, [f, c], a, 'above')).toEqual({ parentId: page, beforeId: null });
  });
});

describe('zoneFor', () => {
  it('uses thirds for containers and halves otherwise', () => {
    expect(zoneFor(2, 28, true)).toBe('above');
    expect(zoneFor(14, 28, true)).toBe('inside');
    expect(zoneFor(26, 28, true)).toBe('below');
    expect(zoneFor(10, 28, false)).toBe('above');
    expect(zoneFor(20, 28, false)).toBe('below');
  });
});
