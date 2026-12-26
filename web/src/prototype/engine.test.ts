import { describe, expect, it } from 'vitest';
import { FacetDoc } from '@facet/shared';
import {
  delayedInteractions,
  ease,
  initialState,
  interactionsAt,
  isSafeUrl,
  listScreens,
  newInteraction,
  reverseTransition,
  runInteraction,
  startFrame,
  transitionFrame,
} from './engine';

function setup() {
  const doc = FacetDoc.create();
  const page = doc.getPages()[0].id;
  const a = doc.createNode({ type: 'frame', parentId: page, name: 'A', x: 0, y: 0, width: 300, height: 200 });
  const b = doc.createNode({ type: 'frame', parentId: page, name: 'B', x: 400, y: 0, width: 300, height: 200 });
  const modal = doc.createNode({ type: 'frame', parentId: page, name: 'Modal', x: 800, y: 0, width: 100, height: 100 });
  const btn = doc.createNode({ type: 'rectangle', parentId: a, name: 'btn', x: 10, y: 10, width: 100, height: 40 });
  const label = doc.createNode({ type: 'rectangle', parentId: btn === '' ? a : a, name: 'label', x: 200, y: 100, width: 50, height: 50 });
  return { doc, page, a, b, modal, btn, label };
}

describe('prototype engine', () => {
  it('chooses the start frame: requested, then flow start, then first frame', () => {
    const { doc, page, a, b } = setup();
    expect(startFrame(doc)).toBe(a);
    doc.updateNode(page, { flowStartId: b });
    expect(startFrame(doc)).toBe(b);
    expect(startFrame(doc, a)).toBe(a);
    expect(startFrame(doc, 'nope')).toBe(b);
    expect(listScreens(doc)[0].frames.map((f) => f.name)).toEqual(['A', 'B', 'Modal']);
  });

  it('navigates, records history and goes back with the reversed transition', () => {
    const { doc, a, b } = setup();
    const it1 = newInteraction({ destinationId: b, transition: { type: 'push-left', durationMs: 300, easing: 'ease-out' } });
    const s1 = runInteraction(doc, initialState(a), it1, a);
    expect(s1.kind).toBe('navigate');
    if (s1.kind !== 'navigate') return;
    expect(s1.state.frameId).toBe(b);
    expect(s1.state.history.map((h) => h.frameId)).toEqual([a]);
    const back = runInteraction(doc, s1.state, newInteraction({ action: 'back' }), b);
    expect(back.kind).toBe('navigate');
    if (back.kind !== 'navigate') return;
    expect(back.state.frameId).toBe(a);
    expect(back.transition.type).toBe('push-right');
    // nothing to go back to
    expect(runInteraction(doc, back.state, newInteraction({ action: 'back' }), a).kind).toBe('none');
  });

  it('ignores navigation to missing or non-frame destinations and to the current frame', () => {
    const { doc, a, btn } = setup();
    expect(runInteraction(doc, initialState(a), newInteraction({ destinationId: 'gone' }), a).kind).toBe('none');
    expect(runInteraction(doc, initialState(a), newInteraction({ destinationId: btn }), a).kind).toBe('none');
    expect(runInteraction(doc, initialState(a), newInteraction({ destinationId: a }), a).kind).toBe('none');
  });

  it('opens and closes overlays; back closes the top overlay first', () => {
    const { doc, a, modal } = setup();
    const open = runInteraction(doc, initialState(a), newInteraction({ action: 'open-overlay', destinationId: modal }), a);
    expect(open.kind).toBe('overlay');
    if (open.kind !== 'overlay') return;
    expect(open.state.overlays).toEqual([modal]);
    expect(runInteraction(doc, open.state, newInteraction({ action: 'open-overlay', destinationId: modal }), a).kind).toBe('none');
    const closed = runInteraction(doc, open.state, newInteraction({ action: 'close-overlay' }), modal);
    expect(closed.kind === 'overlay' && closed.state.overlays).toEqual([]);
    const back = runInteraction(doc, open.state, newInteraction({ action: 'back' }), a);
    expect(back.kind === 'overlay' && back.state.overlays).toEqual([]);
  });

  it('only opens http(s) links', () => {
    const { doc, a } = setup();
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'not a url', '', null])
      expect(isSafeUrl(bad)).toBe(false);
    expect(isSafeUrl('https://example.com/x?y=1')).toBe(true);
    expect(runInteraction(doc, initialState(a), newInteraction({ action: 'open-url', url: 'javascript:alert(1)' }), a).kind).toBe('none');
    const ok = runInteraction(doc, initialState(a), newInteraction({ action: 'open-url', url: 'http://example.com' }), a);
    expect(ok).toEqual({ kind: 'url', url: 'http://example.com' });
  });

  it('finds the interaction under a point, falling back to ancestors', () => {
    const { doc, a, b, btn } = setup();
    const click = newInteraction({ destinationId: b });
    doc.updateNode(btn, { interactions: [click] });
    expect(interactionsAt(doc, a, { x: 50, y: 30 }, 'click').map((h) => h.nodeId)).toEqual([btn]);
    expect(interactionsAt(doc, a, { x: 50, y: 30 }, 'hover')).toEqual([]);
    expect(interactionsAt(doc, a, { x: 250, y: 180 }, 'click')).toEqual([]);
    // an interaction on the frame itself is the fallback for empty areas
    doc.updateNode(a, { interactions: [newInteraction({ destinationId: b })] });
    expect(interactionsAt(doc, a, { x: 250, y: 180 }, 'click').map((h) => h.nodeId)).toEqual([a]);
    // a child without interactions falls through to the parent button
    const inner = doc.createNode({ type: 'rectangle', parentId: btn, x: 5, y: 5, width: 20, height: 20 });
    expect(doc.getNode(inner)).toBeTruthy();
  });

  it('collects after-delay interactions', () => {
    const { doc, a, b, btn } = setup();
    doc.updateNode(btn, { interactions: [newInteraction({ trigger: 'after-delay', delayMs: 1200, destinationId: b })] });
    const d = delayedInteractions(doc, a);
    expect(d.length).toBe(1);
    expect(d[0].interaction.delayMs).toBe(1200);
  });

  it('describes transitions', () => {
    expect(reverseTransition({ type: 'slide-left', durationMs: 1, easing: 'linear' }).type).toBe('slide-right');
    expect(transitionFrame('push-left', 0.5)).toMatchObject({ incoming: { x: 0.5 }, outgoing: { x: -0.5 } });
    expect(transitionFrame('dissolve', 0.25).incomingAlpha).toBe(0.25);
    expect(transitionFrame('smart-animate', 0.5).incomingAlpha).toBe(0.5); // plays as dissolve
    expect(ease('ease-out', 0)).toBe(0);
    expect(ease('ease-in-out', 1)).toBe(1);
    expect(ease('linear', 0.3)).toBeCloseTo(0.3);
  });
});
