import { describe, expect, it } from 'vitest';
import { DEFAULT_AUTO_LAYOUT, FacetDoc, type AutoLayout, type SceneNode } from '@facet/shared';
import { applyPatches, computeAutoLayout, layoutRootsFor, relayout, reorderTarget } from './autoLayout';

function setup(layout: Partial<AutoLayout>, frame: Omit<Partial<SceneNode>, 'parentId'> = {}) {
  const doc = FacetDoc.create();
  const pageId = doc.getPages()[0].id;
  const frameId: string = doc.createNode({
    type: 'frame',
    parentId: pageId,
    width: 300,
    height: 200,
    layout: { ...DEFAULT_AUTO_LAYOUT, mode: 'horizontal', gap: 10, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0, ...layout },
    ...frame,
  });
  const add = (w: number, h: number, extra: Omit<Partial<SceneNode>, 'parentId'> = {}, parent = frameId) =>
    doc.createNode({ type: 'rectangle', parentId: parent, width: w, height: h, ...extra });
  const run = (id = frameId) => applyPatches(doc, computeAutoLayout(doc, id));
  const n = (id: string) => doc.getNode(id)!;
  return { doc, pageId, frameId, add, run, n };
}

describe('computeAutoLayout: stacking', () => {
  it('horizontal stack with gap', () => {
    const { add, run, n } = setup({ gap: 10 });
    const a = add(50, 20);
    const b = add(30, 40);
    run();
    expect([n(a).x, n(a).y, n(b).x, n(b).y]).toEqual([0, 0, 60, 0]);
  });

  it('vertical stack with gap', () => {
    const { add, run, n } = setup({ mode: 'vertical', gap: 5 });
    const a = add(50, 20);
    const b = add(30, 40);
    run();
    expect([n(a).x, n(a).y, n(b).x, n(b).y]).toEqual([0, 0, 0, 25]);
  });

  it('applies per-side padding', () => {
    const { add, run, n } = setup({ paddingLeft: 7, paddingTop: 3, paddingRight: 100, paddingBottom: 100 });
    const a = add(10, 10);
    run();
    expect([n(a).x, n(a).y]).toEqual([7, 3]);
  });

  it('skips hidden children and ignores absolute children', () => {
    const { add, run, n } = setup({ gap: 10 });
    const a = add(50, 20);
    const hidden = add(40, 20, { visible: false, x: 999, y: 999 });
    const abs = add(40, 20, { layoutPositioning: 'absolute', x: 123, y: 45 });
    const b = add(30, 20);
    run();
    expect(n(b).x).toBe(60);
    expect([n(hidden).x, n(hidden).y]).toEqual([999, 999]);
    expect([n(abs).x, n(abs).y]).toEqual([123, 45]);
  });

  it('is idempotent (second pass yields no patches)', () => {
    const { doc, frameId, add, run } = setup({ justify: 'center', align: 'center' });
    add(50, 20);
    add(30, 40);
    run();
    expect(computeAutoLayout(doc, frameId)).toEqual([]);
  });

  it('returns nothing for frames without auto layout', () => {
    const { doc, frameId, add } = setup({ mode: 'none' });
    add(10, 10, { x: 5 });
    expect(computeAutoLayout(doc, frameId)).toEqual([]);
  });

  it('positions rotated children by their rotated bounds', () => {
    const { add, run, n } = setup({ gap: 0 });
    const a = add(20, 10, { rotation: 90 }); // bounds 10 x 20
    const b = add(10, 10);
    run();
    // rotated box occupies x 0..10; its unrotated x is offset by (w-h)/2 = 5 to the left
    expect(n(a).x).toBeCloseTo(-5);
    expect(n(b).x).toBe(10);
  });
});

describe('computeAutoLayout: justify', () => {
  const cases: [AutoLayout['justify'], number[]][] = [
    ['start', [0, 60]],
    ['center', [100, 160]], // content 100 wide in 300 → offset 100
    ['end', [200, 260]],
    ['space-between', [0, 260]],
  ];
  for (const [justify, xs] of cases) {
    it(justify, () => {
      const { add, run, n } = setup({ justify, gap: 10 });
      const a = add(50, 20);
      const b = add(40, 20);
      run();
      expect([n(a).x, n(b).x]).toEqual(xs);
    });
  }

  it('space-between with three children spreads evenly', () => {
    const { add, run, n } = setup({ justify: 'space-between' });
    const ids = [add(50, 10), add(50, 10), add(50, 10)];
    run();
    expect(ids.map((id) => n(id).x)).toEqual([0, 125, 250]);
  });

  it('space-between with one child sits at the start', () => {
    const { add, run, n } = setup({ justify: 'space-between', paddingLeft: 4 });
    const a = add(50, 10);
    run();
    expect(n(a).x).toBe(4);
  });
});

describe('computeAutoLayout: cross-axis align', () => {
  const cases: [AutoLayout['align'], number, number][] = [
    ['start', 0, 20],
    ['center', 90, 20],
    ['end', 180, 20],
    ['stretch', 0, 200],
  ];
  for (const [align, y, h] of cases) {
    it(align, () => {
      const { add, run, n } = setup({ align });
      const a = add(50, 20);
      run();
      expect([n(a).y, n(a).height]).toEqual([y, h]);
    });
  }

  it('vertical align center works on x', () => {
    const { add, run, n } = setup({ mode: 'vertical', align: 'center' });
    const a = add(100, 20);
    run();
    expect(n(a).x).toBe(100);
  });

  it('layoutAlignSelf stretch overrides parent align for that child only', () => {
    const { add, run, n } = setup({ align: 'center', paddingTop: 10, paddingBottom: 10 });
    const a = add(50, 20, { layoutAlignSelf: 'stretch' });
    const b = add(50, 20);
    run();
    expect([n(a).y, n(a).height]).toEqual([10, 180]);
    expect([n(b).y, n(b).height]).toEqual([90, 20]);
  });

  it('cross sizing fill stretches like alignSelf', () => {
    const { add, run, n } = setup({ mode: 'vertical' });
    const a = add(50, 20, { sizingH: 'fill' });
    run();
    expect(n(a).width).toBe(300);
  });
});

describe('computeAutoLayout: grow / fill', () => {
  it('layoutGrow child fills remaining main space', () => {
    const { add, run, n } = setup({ gap: 10, paddingLeft: 10, paddingRight: 10 });
    const a = add(50, 20);
    const b = add(10, 20, { layoutGrow: 1 });
    run();
    expect(n(b).x).toBe(70);
    expect(n(b).width).toBe(220);
    expect(n(a).width).toBe(50);
  });

  it('several fill children share the space equally', () => {
    const { add, run, n } = setup({ gap: 0 });
    const a = add(10, 20, { sizingH: 'fill' });
    const b = add(10, 20, { layoutGrow: 1 });
    const c = add(100, 20);
    run();
    expect([n(a).width, n(b).width, n(b).x, n(c).x]).toEqual([100, 100, 100, 200]);
  });

  it('fill never goes negative', () => {
    const { add, run, n } = setup({ gap: 0 });
    add(400, 20);
    const b = add(10, 20, { layoutGrow: 1 });
    run();
    expect(n(b).width).toBe(0);
  });

  it('fill text switches auto-width text to fixed width', () => {
    const { doc, frameId, run, n } = setup({ mode: 'vertical', align: 'stretch' });
    const t = doc.createNode({ type: 'text', parentId: frameId, characters: 'hi', width: 20, textAutoResize: 'width' });
    run();
    expect(n(t).width).toBe(300);
    expect(n(t).textAutoResize).toBe('height');
  });
});

describe('computeAutoLayout: hug sizing', () => {
  it('hug width and height shrink the frame to content plus padding', () => {
    const { add, run, n, frameId } = setup(
      { gap: 10, paddingLeft: 5, paddingRight: 5, paddingTop: 4, paddingBottom: 6 },
      { sizingH: 'hug', sizingV: 'hug' },
    );
    add(50, 20);
    add(30, 40);
    run();
    expect([n(frameId).width, n(frameId).height]).toEqual([5 + 50 + 10 + 30 + 5, 4 + 40 + 6]);
  });

  it('hug with no children collapses to padding', () => {
    const { run, n, frameId } = setup({ paddingLeft: 8, paddingRight: 8, paddingTop: 2, paddingBottom: 2 }, { sizingH: 'hug', sizingV: 'hug' });
    run();
    expect([n(frameId).width, n(frameId).height]).toEqual([16, 4]);
  });

  it('vertical hug height only keeps width fixed', () => {
    const { add, run, n, frameId } = setup({ mode: 'vertical', gap: 0 }, { sizingV: 'hug' });
    add(50, 20);
    add(50, 30);
    run();
    expect([n(frameId).width, n(frameId).height]).toEqual([300, 50]);
  });

  it('justify is ignored on a hugging main axis', () => {
    const { add, run, n } = setup({ justify: 'end' }, { sizingH: 'hug' });
    const a = add(50, 20);
    run();
    expect(n(a).x).toBe(0);
  });

  it('stretch children in a hugging cross axis take the tallest fixed sibling', () => {
    const { add, run, n, frameId } = setup({}, { sizingV: 'hug' });
    const a = add(50, 60);
    const b = add(50, 10, { layoutAlignSelf: 'stretch' });
    run();
    expect(n(frameId).height).toBe(60);
    expect(n(b).height).toBe(60);
    expect(n(a).height).toBe(60);
  });
});

describe('computeAutoLayout: wrap', () => {
  it('wraps onto new lines and stacks lines with the gap', () => {
    const { add, run, n } = setup({ wrap: true, gap: 10 }, { width: 120 });
    const a = add(50, 20);
    const b = add(50, 30);
    const c = add(50, 20);
    run();
    expect([n(a).x, n(a).y]).toEqual([0, 0]);
    expect([n(b).x, n(b).y]).toEqual([60, 0]);
    expect([n(c).x, n(c).y]).toEqual([0, 40]); // line 1 height 30 + gap 10
  });

  it('wrap with hug height grows to all lines', () => {
    const { add, run, n, frameId } = setup({ wrap: true, gap: 10, paddingTop: 5, paddingBottom: 5 }, { width: 120, sizingV: 'hug' });
    add(50, 20);
    add(50, 30);
    add(50, 20);
    run();
    expect(n(frameId).height).toBe(5 + 30 + 10 + 20 + 5);
  });

  it('aligns within each line', () => {
    const { add, run, n } = setup({ wrap: true, align: 'end', gap: 0 }, { width: 100 });
    const a = add(50, 10);
    add(50, 30);
    run();
    expect(n(a).y).toBe(20);
  });

  it('justifies each line', () => {
    const { add, run, n } = setup({ wrap: true, justify: 'center', gap: 0 }, { width: 100 });
    add(60, 10);
    const b = add(40, 10);
    const c = add(30, 10);
    run();
    // line 1: 60 + 40 = 100 exact; line 2: 30 centered → 35
    expect(n(b).x).toBe(60);
    expect(n(c).x).toBe(35);
  });
});

describe('computeAutoLayout: nesting', () => {
  it('resolves nested hug frames bottom-up', () => {
    const { doc, frameId, add, run, n } = setup({ gap: 10 }, { sizingH: 'hug', sizingV: 'hug' });
    const inner = doc.createNode({
      type: 'frame',
      parentId: frameId,
      width: 1,
      height: 1,
      sizingH: 'hug',
      sizingV: 'hug',
      layout: { ...DEFAULT_AUTO_LAYOUT, mode: 'vertical', gap: 5, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 },
    });
    add(40, 10, {}, inner);
    add(20, 10, {}, inner);
    const after = add(30, 30);
    run();
    expect([n(inner).width, n(inner).height]).toEqual([40, 25]);
    expect(n(after).x).toBe(50);
    expect([n(frameId).width, n(frameId).height]).toEqual([80, 30]);
  });

  it('re-flows a nested frame that the parent stretches', () => {
    const { doc, frameId, add, run, n } = setup({ mode: 'vertical', align: 'stretch' });
    const inner = doc.createNode({
      type: 'frame',
      parentId: frameId,
      width: 50,
      height: 20,
      layout: { ...DEFAULT_AUTO_LAYOUT, mode: 'horizontal', justify: 'end', gap: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 },
    });
    const leaf = add(10, 10, {}, inner);
    run();
    expect(n(inner).width).toBe(300);
    expect(n(leaf).x).toBe(290);
  });

  it('a nested grow frame lays out its own children at the granted size', () => {
    const { doc, frameId, add, run, n } = setup({ gap: 0 });
    add(100, 10);
    const inner = doc.createNode({
      type: 'frame',
      parentId: frameId,
      width: 10,
      height: 10,
      layoutGrow: 1,
      layout: { ...DEFAULT_AUTO_LAYOUT, mode: 'horizontal', justify: 'center', gap: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 },
    });
    const leaf = add(20, 10, {}, inner);
    run();
    expect(n(inner).width).toBe(200);
    expect(n(leaf).x).toBe(90);
  });
});

describe('layout roots and relayout', () => {
  it('climbs nested auto-layout chain to the outermost flow frame', () => {
    const { doc, frameId, add } = setup({}, { sizingH: 'hug' });
    const inner = doc.createNode({ type: 'frame', parentId: frameId, layout: { ...DEFAULT_AUTO_LAYOUT, mode: 'vertical' } });
    const leaf = add(10, 10, {}, inner);
    expect(layoutRootsFor(doc, [leaf])).toEqual([frameId]);
  });

  it('a hidden child still re-flows its parent', () => {
    const { doc, frameId, add } = setup({});
    const a = add(10, 10, { visible: false });
    expect(layoutRootsFor(doc, [a])).toEqual([frameId]);
  });

  it('non-auto-layout parents are not roots', () => {
    const { doc, pageId } = setup({});
    const plain = doc.createNode({ type: 'rectangle', parentId: pageId });
    expect(layoutRootsFor(doc, [plain])).toEqual([]);
  });

  it('relayout after a size change moves siblings', () => {
    const { doc, frameId, add, run, n } = setup({ gap: 10 });
    const a = add(50, 20);
    const b = add(30, 20);
    run();
    doc.updateNode(a, { width: 80 });
    applyPatches(doc, relayout(doc, [a]));
    expect(n(b).x).toBe(90);
    expect(frameId).toBeTruthy();
  });
});

describe('reorderTarget (drag-reorder)', () => {
  it('moves a dragged child behind the sibling it passed', () => {
    const { doc, frameId, add, run } = setup({ gap: 10 });
    const a = add(50, 20);
    const b = add(50, 20);
    const c = add(50, 20);
    run();
    doc.updateNode(a, { x: 100 }); // centre 125: between b (85) and c (145)
    const t = reorderTarget(doc, a);
    expect(t).toEqual({ beforeId: c });
    doc.moveNode(a, frameId, t!.beforeId);
    expect(doc.getChildIds(frameId)).toEqual([b, a, c]);
  });

  it('moves to the end when dragged past the last child', () => {
    const { doc, frameId, add, run } = setup({ gap: 10 });
    const a = add(50, 20);
    const b = add(50, 20);
    run();
    doc.updateNode(a, { x: 200 });
    const t = reorderTarget(doc, a);
    expect(t).toEqual({ beforeId: null });
    doc.moveNode(a, frameId, t!.beforeId);
    expect(doc.getChildIds(frameId)).toEqual([b, a]);
  });

  it('returns undefined when the order already matches', () => {
    const { doc, add, run } = setup({ gap: 10 });
    const a = add(50, 20);
    add(50, 20);
    run();
    doc.updateNode(a, { x: 5 });
    expect(reorderTarget(doc, a)).toBeUndefined();
  });

  it('uses the vertical axis for vertical stacks', () => {
    const { doc, add, run } = setup({ mode: 'vertical', gap: 0 });
    const a = add(50, 20);
    const b = add(50, 20);
    run();
    doc.updateNode(b, { y: -15 });
    expect(reorderTarget(doc, b)).toEqual({ beforeId: a });
  });
});
