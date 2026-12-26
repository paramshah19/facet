import { describe, expect, it } from 'vitest';
import { FacetDoc, apply, type Matrix } from '@facet/shared';
import { resizeBox, resizeRect, rectToRectMatrix, reparentKeepWorld, snapAngle, handleDir, deltaToParent, type Box } from './transform';

const I: Matrix = [1, 0, 0, 1, 0, 0];
const box = (o: Partial<Box> = {}): Box => ({ x: 10, y: 20, width: 100, height: 50, rotation: 0, flipX: false, flipY: false, ...o });

describe('resizeBox', () => {
  it('drags the se handle', () => {
    const b = resizeBox(box(), I, 'se', { x: 110, y: 70 }, { x: 150, y: 90 });
    expect([b.x, b.y, b.width, b.height]).toEqual([10, 20, 140, 70]);
  });
  it('drags the nw handle, keeping the opposite corner fixed', () => {
    const b = resizeBox(box(), I, 'nw', { x: 10, y: 20 }, { x: 0, y: 0 });
    expect([b.x, b.y, b.width, b.height]).toEqual([0, 0, 110, 70]);
  });
  it('edge handles change one axis only', () => {
    const b = resizeBox(box(), I, 'e', { x: 110, y: 45 }, { x: 160, y: 999 });
    expect([b.width, b.height]).toEqual([150, 50]);
  });
  it('keeps the aspect ratio with keepRatio', () => {
    const b = resizeBox(box(), I, 'se', { x: 110, y: 70 }, { x: 210, y: 75 }, { keepRatio: true });
    expect(b.width / b.height).toBeCloseTo(2, 5);
    expect(b.width).toBe(200);
  });
  it('resizes from the center with fromCenter', () => {
    const b = resizeBox(box(), I, 'e', { x: 110, y: 45 }, { x: 130, y: 45 }, { fromCenter: true });
    expect([b.x, b.width]).toEqual([-10, 140]);
  });
  it('flips when dragged past the opposite edge', () => {
    const b = resizeBox(box(), I, 'e', { x: 110, y: 45 }, { x: -40, y: 45 });
    expect(b.flipX).toBe(true);
    expect(b.width).toBe(50);
  });
  it('resizes rotated nodes along their own axes', () => {
    // rotated 90 degrees: local +x points down the page. Dragging the e handle down by 30 grows width by 30.
    const r = box({ x: 0, y: 0, width: 100, height: 50, rotation: 90 });
    const b = resizeBox(r, I, 'e', { x: 25, y: 120 }, { x: 25, y: 150 });
    expect(b.width).toBeCloseTo(130, 5);
    expect(b.height).toBeCloseTo(50, 5);
    expect(b.rotation).toBe(90);
  });
  it('respects the minimum size', () => {
    const b = resizeBox(box(), I, 'se', { x: 110, y: 70 }, { x: 10, y: 20 }, { min: 1 });
    expect(b.width).toBeGreaterThanOrEqual(1);
  });
});

describe('resizeRect / rectToRectMatrix', () => {
  it('maps the old rect onto the new one', () => {
    const from = { x: 0, y: 0, width: 100, height: 100 };
    const r = resizeRect(from, 'se', { x: 100, y: 100 }, { x: 200, y: 150 });
    const m = rectToRectMatrix(from, r.rect, r.flipX, r.flipY);
    expect(apply(m, { x: 100, y: 100 })).toEqual({ x: 200, y: 150 });
    expect(apply(m, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(apply(m, { x: 50, y: 50 })).toEqual({ x: 100, y: 75 });
  });
});

describe('helpers', () => {
  it('snapAngle snaps to 15 degrees', () => {
    expect(snapAngle(7)).toBe(0);
    expect(snapAngle(8)).toBe(15);
    expect(snapAngle(-44)).toBe(-45);
  });
  it('handleDir', () => {
    expect(handleDir('nw')).toEqual({ hx: -1, hy: -1 });
    expect(handleDir('s')).toEqual({ hx: 0, hy: 1 });
  });
  it('deltaToParent un-rotates deltas', () => {
    const rot90: Matrix = [0, 1, -1, 0, 0, 0];
    const d = deltaToParent(rot90, { x: 0, y: 10 });
    expect(d.x).toBeCloseTo(10);
    expect(d.y).toBeCloseTo(0);
  });
});

describe('reparentKeepWorld', () => {
  it('keeps the page position when moving into a translated frame', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const frame = doc.createNode({ type: 'frame', parentId: page, x: 200, y: 100, width: 300, height: 300 });
    const r = doc.createNode({ type: 'rectangle', parentId: page, x: 250, y: 150, width: 40, height: 40 });
    const before = doc.getWorldMatrix(r);
    reparentKeepWorld(doc, r, frame);
    expect(doc.getNode(r)!.parentId).toBe(frame);
    expect(doc.getNode(r)!.x).toBe(50);
    expect(doc.getNode(r)!.y).toBe(50);
    expect(doc.getWorldMatrix(r)).toEqual(before);
  });
  it('keeps position and rotation when moving into a rotated frame', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const frame = doc.createNode({ type: 'frame', parentId: page, x: 0, y: 0, width: 200, height: 200, rotation: 30 });
    const r = doc.createNode({ type: 'rectangle', parentId: page, x: 300, y: 50, width: 40, height: 20, rotation: 10 });
    const c0 = apply(doc.getWorldMatrix(r), { x: 20, y: 10 });
    reparentKeepWorld(doc, r, frame);
    const c1 = apply(doc.getWorldMatrix(r), { x: 20, y: 10 });
    expect(c1.x).toBeCloseTo(c0.x, 4);
    expect(c1.y).toBeCloseTo(c0.y, 4);
    expect(Math.abs(doc.getNode(r)!.rotation + 20)).toBeLessThan(1e-3);
  });
  it('refuses to move a node into its own descendant', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const a = doc.createNode({ type: 'frame', parentId: page });
    const b = doc.createNode({ type: 'frame', parentId: a });
    reparentKeepWorld(doc, a, b);
    expect(doc.getNode(a)!.parentId).toBe(page);
  });
});
