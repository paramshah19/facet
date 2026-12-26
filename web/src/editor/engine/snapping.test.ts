import { describe, expect, it } from 'vitest';
import { snapRect, snapValue, snapCandidates, alignmentGuides } from './snapping';
import { alignRects, distributeRects } from './align';

const R = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe('snapRect', () => {
  it('snaps edges within the threshold', () => {
    const r = snapRect(R(103, 50, 40, 40), [R(0, 0, 100, 100)], 6);
    expect(r.dx).toBe(-3);
    expect(r.guides.some((g) => g.axis === 'x' && g.pos === 100)).toBe(true);
  });
  it('does not snap outside the threshold', () => {
    const r = snapRect(R(120, 150, 10, 10), [R(0, 0, 100, 100)], 6);
    expect(r.dx).toBe(0);
    expect(r.dy).toBe(0);
  });
  it('snaps centers', () => {
    expect(snapRect(R(35, 200, 30, 30), [R(0, 0, 100, 100)], 6).dx).toBe(0);
    expect(snapRect(R(38, 200, 30, 30), [R(0, 0, 100, 100)], 6).dx).toBe(-3);
  });
  it('can disable an axis', () => {
    const r = snapRect(R(103, 103, 10, 10), [R(0, 0, 100, 100)], 6, { x: false });
    expect(r.dx).toBe(0);
    expect(r.dy).toBe(-3);
  });
  it('snaps to equal spacing between neighbours', () => {
    const r = snapRect(R(202, 0, 50, 50), [R(0, 0, 50, 50), R(100, 0, 50, 50)], 4);
    expect(r.dx).toBe(-2);
    expect(r.spacing.length).toBeGreaterThan(0);
  });
  it('alignmentGuides reports lined-up edges', () => {
    const g = alignmentGuides(R(100, 0, 20, 20), [R(0, 0, 100, 100)]);
    expect(g.some((x) => x.axis === 'x' && x.pos === 100)).toBe(true);
  });
});

describe('snapValue', () => {
  it('picks the nearest candidate', () => {
    expect(snapValue(98, [100, 90], 5)).toEqual({ value: 100, snapped: 100 });
    expect(snapValue(50, [100], 5)).toEqual({ value: 50, snapped: null });
  });
  it('snapCandidates lists edges and centers', () => {
    expect(snapCandidates([R(0, 0, 100, 40)], 'x')).toEqual([0, 50, 100]);
  });
});

describe('alignRects', () => {
  const rects = [R(0, 0, 10, 10), R(30, 20, 20, 20), R(100, 50, 10, 30)];
  it('left / right', () => {
    expect(alignRects(rects, 'left').map((d) => d.x)).toEqual([0, -30, -100]);
    expect(alignRects(rects, 'right').map((d) => d.x)).toEqual([100, 60, 0]);
  });
  it('centers', () => {
    const d = alignRects(rects, 'hcenter');
    expect(d[0].x).toBe(50);
    expect(d[2].x).toBe(-50);
    expect(alignRects(rects, 'vcenter')[1].y).toBe(40 - 30);
  });
  it('top / bottom', () => {
    expect(alignRects(rects, 'top').map((d) => d.y)).toEqual([0, -20, -50]);
    expect(alignRects(rects, 'bottom').map((d) => d.y)).toEqual([70, 40, 0]);
  });
  it('aligns to an explicit target', () => {
    expect(alignRects([R(5, 5, 10, 10)], 'left', R(100, 0, 50, 50))[0].x).toBe(95);
  });
});

describe('distributeRects', () => {
  it('makes horizontal gaps equal and keeps the outer items in place', () => {
    const rects = [R(0, 0, 10, 10), R(15, 0, 10, 10), R(100, 0, 10, 10)];
    const d = distributeRects(rects, 'x');
    const moved = rects.map((r, i) => r.x + d[i].x);
    expect(moved[0]).toBe(0);
    expect(moved[2]).toBe(100);
    expect(moved[1] - (moved[0] + 10)).toBe(moved[2] - (moved[1] + 10));
  });
  it('handles unsorted input', () => {
    const rects = [R(100, 0, 10, 10), R(0, 0, 10, 10), R(15, 0, 10, 10)];
    const d = distributeRects(rects, 'x');
    const moved = rects.map((r, i) => r.x + d[i].x).sort((a, b) => a - b);
    expect(moved[1] - (moved[0] + 10)).toBe(moved[2] - (moved[1] + 10));
  });
});
