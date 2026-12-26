import { describe, expect, it } from 'vitest';
import { normalizePath, parsePath, serializePath, pathBounds, flattenPath } from './pathData';
import { penCommands, penToVector, pencilToVector, simplifyPoints } from './tools/penPath';

describe('penToVector', () => {
  it('normalises a straight path to its bounding box', () => {
    const v = penToVector(
      [
        { x: 100, y: 200, out: null },
        { x: 150, y: 260, out: null },
      ],
      false,
    )!;
    expect([v.x, v.y, v.width, v.height]).toEqual([100, 200, 50, 60]);
    expect(v.path).toBe('M0 0 L50 60');
    expect([v.pathWidth, v.pathHeight]).toEqual([50, 60]);
  });
  it('needs two anchors', () => {
    expect(penToVector([{ x: 0, y: 0, out: null }], false)).toBeNull();
  });
  it('closes shapes with three or more anchors', () => {
    const cmds = penCommands(
      [
        { x: 0, y: 0, out: null },
        { x: 10, y: 0, out: null },
        { x: 10, y: 10, out: null },
      ],
      true,
    );
    expect(cmds[cmds.length - 1]).toEqual({ c: 'Z' });
  });
  it('uses bezier segments when a handle is dragged', () => {
    const cmds = penCommands(
      [
        { x: 0, y: 0, out: { x: 10, y: 0 } },
        { x: 50, y: 50, out: null },
      ],
      false,
    );
    expect(cmds[1].c).toBe('C');
  });
  it('bounds include curve extremes, not only anchors', () => {
    const cmds = penCommands(
      [
        { x: 0, y: 0, out: { x: 0, y: -100 } },
        { x: 100, y: 0, out: { x: 100, y: 100 } },
      ],
      false,
    );
    const b = pathBounds(cmds)!;
    expect(b.y).toBeLessThan(0);
  });
});

describe('path data', () => {
  it('parse / serialize round trip', () => {
    const d = 'M10 20 L30 40 C1 2 3 4 5 6 Z';
    expect(serializePath(parsePath(d))).toBe(d);
  });
  it('parses relative and shorthand commands', () => {
    const cmds = parsePath('m10 10 l5 0 h5 v5 z');
    const flat = flattenPath(cmds)[0];
    expect(flat.points.slice(0, 4)).toEqual([
      { x: 10, y: 10 },
      { x: 15, y: 10 },
      { x: 20, y: 10 },
      { x: 20, y: 15 },
    ]);
    expect(flat.closed).toBe(true);
  });
  it('normalizePath moves the bbox to the origin', () => {
    const n = normalizePath(parsePath('M 5 5 L 15 25'))!;
    expect(n.path).toBe('M0 0 L10 20');
    expect(n.bounds).toEqual({ x: 5, y: 5, width: 10, height: 20 });
  });
});

describe('pencil', () => {
  it('simplifies collinear points', () => {
    const pts = Array.from({ length: 20 }, (_, i) => ({ x: i, y: i * 2 }));
    expect(simplifyPoints(pts, 0.5)).toEqual([pts[0], pts[19]]);
  });
  it('keeps real corners', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 10 },
      { x: 20, y: 20 },
    ];
    expect(simplifyPoints(pts, 0.5)).toEqual([pts[0], pts[2], pts[4]]);
  });
  it('turns a stroke into a vector node', () => {
    const pts = Array.from({ length: 30 }, (_, i) => ({ x: 100 + i * 4, y: 50 + Math.sin(i / 3) * 20 }));
    const v = pencilToVector(pts, 1)!;
    expect(v.x).toBeCloseTo(100, 0);
    expect(v.width).toBeGreaterThan(100);
    expect(v.path.startsWith('M')).toBe(true);
    expect(pencilToVector([{ x: 0, y: 0 }])).toBeNull();
  });
});
