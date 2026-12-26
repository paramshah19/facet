import { describe, expect, it } from 'vitest';
import { DEFAULT_AUTO_LAYOUT, FacetDoc, solid } from '@facet/shared';
import { attachDesignRuntime } from './runtime';
import { createComponent, createInstance } from '../components/components';
import { applyStyle, createStyleFromNode, deleteStyle } from './styles';

function setup() {
  const doc = FacetDoc.create();
  const pageId = doc.getPages()[0].id;
  const detach = attachDesignRuntime(doc);
  const frame = doc.createNode({
    type: 'frame',
    parentId: pageId,
    width: 300,
    height: 100,
    sizingH: 'hug',
    layout: { ...DEFAULT_AUTO_LAYOUT, mode: 'horizontal', gap: 10, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 },
  });
  return { doc, pageId, frame, detach };
}

describe('design runtime', () => {
  it('re-flows auto layout when a child is added or resized', () => {
    const { doc, frame } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: frame, width: 50, height: 20, x: 77 });
    const b = doc.createNode({ type: 'rectangle', parentId: frame, width: 30, height: 20 });
    expect(doc.getNode(a)!.x).toBe(0);
    expect(doc.getNode(b)!.x).toBe(60);
    expect(doc.getNode(frame)!.width).toBe(90);
    doc.updateNode(a, { width: 70 });
    expect(doc.getNode(b)!.x).toBe(80);
    expect(doc.getNode(frame)!.width).toBe(110);
  });

  it('re-flows when a child is deleted or hidden', () => {
    const { doc, frame } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: frame, width: 50, height: 20 });
    const b = doc.createNode({ type: 'rectangle', parentId: frame, width: 30, height: 20 });
    const c = doc.createNode({ type: 'rectangle', parentId: frame, width: 30, height: 20 });
    doc.updateNode(a, { visible: false });
    expect(doc.getNode(b)!.x).toBe(0);
    doc.deleteNodes([b]);
    expect(doc.getNode(c)!.x).toBe(0);
    expect(doc.getNode(frame)!.width).toBe(30);
  });

  it('the user edit and its re-flow are one undo step', () => {
    const { doc, frame } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: frame, width: 50, height: 20 });
    const b = doc.createNode({ type: 'rectangle', parentId: frame, width: 30, height: 20 });
    doc.stopCapturing();
    doc.updateNode(a, { width: 100 });
    expect(doc.getNode(b)!.x).toBe(110);
    doc.undo();
    expect(doc.getNode(a)!.width).toBe(50);
    expect(doc.getNode(b)!.x).toBe(60);
    doc.redo();
    expect(doc.getNode(a)!.width).toBe(100);
    expect(doc.getNode(b)!.x).toBe(110);
  });

  it('ignores remote changes', () => {
    const { doc, frame } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: frame, width: 50, height: 20 });
    const b = doc.createNode({ type: 'rectangle', parentId: frame, width: 30, height: 20 });
    // another client changes a's width without re-flowing (pretend it is an old client)
    const other = FacetDoc.fromState(doc.encodeState());
    other.updateNode(a, { width: 90 });
    doc.applyUpdate(other.encodeState(), 'remote');
    expect(doc.getNode(a)!.width).toBe(90);
    expect(doc.getNode(b)!.x).toBe(60);
  });

  it('reorders a child dragged past a sibling', () => {
    const { doc, frame } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: frame, width: 50, height: 20 });
    const b = doc.createNode({ type: 'rectangle', parentId: frame, width: 50, height: 20 });
    doc.updateNode(a, { x: 90 });
    expect(doc.getChildIds(frame)).toEqual([b, a]);
    expect(doc.getNode(b)!.x).toBe(0);
    expect(doc.getNode(a)!.x).toBe(60);
  });

  it('syncs instances and records overrides automatically', () => {
    const { doc, pageId } = setup();
    const btn = doc.createNode({ type: 'frame', parentId: pageId, width: 100, height: 40 });
    const label = doc.createNode({ type: 'text', parentId: btn, characters: 'OK' });
    createComponent(doc, [btn]);
    const inst = createInstance(doc, btn, pageId, 200, 0)!;
    const copy = doc.getChildIds(inst)[0];
    doc.updateNode(label, { characters: 'Go' });
    expect(doc.getNode(copy)!.characters).toBe('Go');
    doc.updateNode(copy, { characters: 'Mine' });
    expect(doc.getNode(copy)!.overrides).toEqual(['characters']);
    doc.updateNode(label, { characters: 'Again', fills: [solid('#ff0000')] });
    expect(doc.getNode(copy)!.characters).toBe('Mine');
    expect(doc.getNode(copy)!.fills).toEqual([solid('#ff0000')]);
  });

  it('propagates shared style changes to linked nodes', () => {
    const { doc, pageId } = setup();
    const r1 = doc.createNode({ type: 'rectangle', parentId: pageId, fills: [solid('#123456')] });
    const r2 = doc.createNode({ type: 'rectangle', parentId: pageId });
    const sid = createStyleFromNode(doc, r1, 'fill', 'Brand')!;
    applyStyle(doc, [r2], 'fill', sid);
    expect(doc.getNode(r2)!.fills).toEqual([solid('#123456')]);
    doc.setStyle({ ...doc.styles.get(sid)!, fills: [solid('#abcdef')] });
    expect(doc.getNode(r1)!.fills).toEqual([solid('#abcdef')]);
    expect(doc.getNode(r2)!.fills).toEqual([solid('#abcdef')]);
    deleteStyle(doc, sid);
    expect(doc.getNode(r1)!.fillStyleId).toBeNull();
    expect(doc.getNode(r1)!.fills).toEqual([solid('#abcdef')]);
  });

  it('detaching stops all work', () => {
    const { doc, frame, detach } = setup();
    detach();
    const a = doc.createNode({ type: 'rectangle', parentId: frame, width: 50, height: 20, x: 77 });
    expect(doc.getNode(a)!.x).toBe(77);
  });
});
