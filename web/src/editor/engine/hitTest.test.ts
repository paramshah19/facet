import { describe, expect, it } from 'vitest';
import { FacetDoc } from '@facet/shared';
import { hitChain, hitTest, pointInPolygon, distToSegment } from './hitTest';

function setup() {
  const doc = FacetDoc.create();
  const page = doc.getPages()[0].id;
  return { doc, page };
}

describe('hitTest', () => {
  it('hits the front-most node and misses empty space', () => {
    const { doc, page } = setup();
    const back = doc.createNode({ type: 'rectangle', parentId: page, x: 0, y: 0, width: 100, height: 100 });
    const front = doc.createNode({ type: 'rectangle', parentId: page, x: 50, y: 50, width: 100, height: 100 });
    expect(hitTest(doc, page, { x: 75, y: 75 })).toBe(front);
    expect(hitTest(doc, page, { x: 10, y: 10 })).toBe(back);
    expect(hitTest(doc, page, { x: 300, y: 300 })).toBeNull();
  });

  it('respects rotation: a point inside the unrotated box but outside the rotated one misses', () => {
    const { doc, page } = setup();
    const id = doc.createNode({ type: 'rectangle', parentId: page, x: 0, y: 0, width: 100, height: 20, rotation: 90 });
    // rotated 90 degrees around (50,10): now covers x in [40,60], y in [-40,60]
    expect(hitTest(doc, page, { x: 50, y: -30 })).toBe(id);
    expect(hitTest(doc, page, { x: 90, y: 10 }, { tolerance: 0 })).toBeNull();
    expect(hitTest(doc, page, { x: 10, y: 10 }, { tolerance: 0 })).toBeNull();
  });

  it('hits rotated children inside a rotated frame', () => {
    const { doc, page } = setup();
    const frame = doc.createNode({ type: 'frame', parentId: page, x: 100, y: 100, width: 200, height: 100, rotation: 90 });
    const child = doc.createNode({ type: 'rectangle', parentId: frame, x: 0, y: 0, width: 50, height: 50 });
    const m = doc.getWorldMatrix(child);
    const p = { x: m[0] * 25 + m[2] * 25 + m[4], y: m[1] * 25 + m[3] * 25 + m[5] };
    expect(hitChain(doc, page, p)).toEqual([frame, child]);
  });

  it('skips hidden and locked nodes', () => {
    const { doc, page } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: page, x: 0, y: 0, width: 50, height: 50 });
    const b = doc.createNode({ type: 'rectangle', parentId: page, x: 0, y: 0, width: 50, height: 50, locked: true });
    doc.createNode({ type: 'rectangle', parentId: page, x: 0, y: 0, width: 50, height: 50, visible: false });
    expect(hitTest(doc, page, { x: 10, y: 10 })).toBe(a);
    expect(hitTest(doc, page, { x: 10, y: 10 }, { includeLocked: true })).toBe(b);
  });

  it('uses the ellipse shape, not its bounding box', () => {
    const { doc, page } = setup();
    const e = doc.createNode({ type: 'ellipse', parentId: page, x: 0, y: 0, width: 100, height: 100 });
    expect(hitTest(doc, page, { x: 50, y: 50 })).toBe(e);
    expect(hitTest(doc, page, { x: 2, y: 2 }, { tolerance: 0 })).toBeNull();
  });

  it('selects the top-level ancestor by default and the leaf with deep', () => {
    const { doc, page } = setup();
    const g = doc.createNode({ type: 'group', parentId: page, x: 0, y: 0, width: 100, height: 100 });
    const leaf = doc.createNode({ type: 'rectangle', parentId: g, x: 0, y: 0, width: 100, height: 100 });
    expect(hitTest(doc, page, { x: 10, y: 10 })).toBe(g);
    expect(hitTest(doc, page, { x: 10, y: 10 }, { deep: true })).toBe(leaf);
  });

  it('hits thin lines within tolerance', () => {
    const { doc, page } = setup();
    const l = doc.createNode({ type: 'line', parentId: page, x: 0, y: 0, width: 100, height: 0 });
    expect(hitTest(doc, page, { x: 50, y: 2 }, { tolerance: 3 })).toBe(l);
    expect(hitTest(doc, page, { x: 50, y: 20 }, { tolerance: 3 })).toBeNull();
  });
});

describe('geometry helpers', () => {
  it('pointInPolygon', () => {
    const tri = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ];
    expect(pointInPolygon({ x: 2, y: 2 }, tri)).toBe(true);
    expect(pointInPolygon({ x: 8, y: 8 }, tri)).toBe(false);
  });
  it('distToSegment', () => {
    expect(distToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(distToSegment({ x: 14, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(4);
  });
});
