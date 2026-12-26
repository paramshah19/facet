import { describe, expect, it } from 'vitest';
import { FacetDoc, solid } from '@facet/shared';
import {
  createComponent,
  createInstance,
  detachInstance,
  instancesOf,
  recordOverrides,
  resetInstance,
  sourceOf,
  syncAffected,
} from './components';

function setup() {
  const doc = FacetDoc.create();
  const pageId = doc.getPages()[0].id;
  const frame = doc.createNode({ type: 'frame', parentId: pageId, name: 'Button', x: 10, y: 20, width: 120, height: 40 });
  const label = doc.createNode({ type: 'text', parentId: frame, name: 'Label', characters: 'OK', x: 8, y: 10 });
  const icon = doc.createNode({ type: 'rectangle', parentId: frame, name: 'Icon', x: 90, y: 10, width: 20, height: 20 });
  return { doc, pageId, frame, label, icon };
}

/** Simulates the runtime: user edits are recorded as overrides, then instances re-sync. */
function userEdit(doc: FacetDoc, fn: () => void) {
  const changed = new Set<string>();
  const off = doc.subscribe((c) => c.changedIds.forEach((id) => changed.add(id)));
  doc.transact(fn);
  off();
  doc.transact(() => {
    recordOverrides(doc, changed);
    syncAffected(doc, changed);
  });
}

describe('components', () => {
  it('turns a single frame into a component in place', () => {
    const { doc, frame } = setup();
    expect(createComponent(doc, [frame])).toBe(frame);
    expect(doc.getNode(frame)!.type).toBe('component');
  });

  it('wraps a non-frame selection in a new component', () => {
    const { doc, pageId } = setup();
    const a = doc.createNode({ type: 'rectangle', parentId: pageId, x: 100, y: 100, width: 10, height: 10 });
    const b = doc.createNode({ type: 'ellipse', parentId: pageId, x: 130, y: 120, width: 10, height: 10 });
    const comp = createComponent(doc, [a, b])!;
    const c = doc.getNode(comp)!;
    expect(c.type).toBe('component');
    expect([c.x, c.y, c.width, c.height]).toEqual([100, 100, 40, 30]);
    expect(doc.getChildIds(comp)).toEqual([a, b]);
    expect([doc.getNode(b)!.x, doc.getNode(b)!.y]).toEqual([30, 20]);
  });

  it('creates an instance with copies linked to master nodes', () => {
    const { doc, pageId, frame, label, icon } = setup();
    createComponent(doc, [frame]);
    const inst = createInstance(doc, frame, pageId, 300, 0)!;
    const n = doc.getNode(inst)!;
    expect(n.type).toBe('instance');
    expect(n.componentId).toBe(frame);
    expect([n.x, n.y, n.width, n.height]).toEqual([300, 0, 120, 40]);
    const kids = doc.getChildren(inst);
    expect(kids.map((k) => k.masterNodeId)).toEqual([label, icon]);
    expect(kids[0].characters).toBe('OK');
    expect(instancesOf(doc, frame).map((i) => i.id)).toEqual([inst]);
  });

  it('refuses to instance a component inside itself', () => {
    const { doc, frame } = setup();
    createComponent(doc, [frame]);
    expect(createInstance(doc, frame, frame, 0, 0)).toBeNull();
  });

  it('propagates master changes to instances', () => {
    const { doc, pageId, frame, label, icon } = setup();
    createComponent(doc, [frame]);
    const inst = createInstance(doc, frame, pageId, 300, 0)!;
    userEdit(doc, () => {
      doc.updateNode(label, { characters: 'Submit' });
      doc.updateNode(icon, { fills: [solid('#ff0000')] });
      doc.updateNode(frame, { width: 200 });
    });
    const [l, i] = doc.getChildren(inst);
    expect(l.characters).toBe('Submit');
    expect(i.fills).toEqual([solid('#ff0000')]);
    expect(doc.getNode(inst)!.width).toBe(200);
    // the instance keeps its own position
    expect(doc.getNode(inst)!.x).toBe(300);
  });

  it('records overrides and preserves them across master changes', () => {
    const { doc, pageId, frame, label } = setup();
    createComponent(doc, [frame]);
    const inst = createInstance(doc, frame, pageId, 300, 0)!;
    const copy = doc.getChildren(inst)[0];
    userEdit(doc, () => doc.updateNode(copy.id, { characters: 'Cancel' }));
    expect(doc.getNode(copy.id)!.overrides).toEqual(['characters']);
    userEdit(doc, () => doc.updateNode(label, { characters: 'Submit', x: 12 }));
    expect(doc.getNode(copy.id)!.characters).toBe('Cancel');
    expect(doc.getNode(copy.id)!.x).toBe(12); // non-overridden keys still follow the master
  });

  it('moving an instance is not an override; resizing is', () => {
    const { doc, pageId, frame } = setup();
    createComponent(doc, [frame]);
    const inst = createInstance(doc, frame, pageId, 300, 0)!;
    userEdit(doc, () => doc.updateNode(inst, { x: 400, y: 50 }));
    expect(doc.getNode(inst)!.overrides).toEqual([]);
    userEdit(doc, () => doc.updateNode(inst, { height: 80 }));
    expect(doc.getNode(inst)!.overrides).toEqual(['height']);
    userEdit(doc, () => doc.updateNode(frame, { height: 60, width: 150 }));
    expect([doc.getNode(inst)!.width, doc.getNode(inst)!.height]).toEqual([150, 80]);
  });

  it('adds and removes children when the master changes structure', () => {
    const { doc, pageId, frame, icon } = setup();
    createComponent(doc, [frame]);
    const inst = createInstance(doc, frame, pageId, 300, 0)!;
    let badge = '';
    userEdit(doc, () => {
      badge = doc.createNode({ type: 'ellipse', parentId: frame, name: 'Badge' });
    });
    expect(doc.getChildren(inst).map((k) => k.masterNodeId)).toContain(badge);
    userEdit(doc, () => doc.deleteNodes([icon]));
    expect(doc.getChildren(inst).map((k) => k.masterNodeId)).not.toContain(icon);
    expect(doc.getChildren(inst)).toHaveLength(2);
  });

  it('keeps child order in sync with the master', () => {
    const { doc, pageId, frame, label, icon } = setup();
    createComponent(doc, [frame]);
    const inst = createInstance(doc, frame, pageId, 300, 0)!;
    userEdit(doc, () => doc.reorder(label, 'front'));
    expect(doc.getChildIds(frame)).toEqual([icon, label]);
    expect(doc.getChildren(inst).map((k) => k.masterNodeId)).toEqual([icon, label]);
  });

  it('syncs nested instances through components that contain them', () => {
    const { doc, pageId, frame, label } = setup();
    createComponent(doc, [frame]);
    const card = doc.createNode({ type: 'component', parentId: pageId, name: 'Card', width: 300, height: 200 });
    const nested = createInstance(doc, frame, card, 10, 10)!;
    const cardInst = createInstance(doc, card, pageId, 0, 400)!;
    const nestedCopy = doc.getChildren(cardInst)[0];
    expect(nestedCopy.type).toBe('instance');
    expect(nestedCopy.masterNodeId).toBe(nested);
    expect(sourceOf(doc, doc.getChildren(nestedCopy.id)[0])!.id).toBe(doc.getChildIds(nested)[0]);

    userEdit(doc, () => doc.updateNode(label, { characters: 'Deep' }));
    expect(doc.getChildren(nested)[0].characters).toBe('Deep');
    expect(doc.getChildren(nestedCopy.id)[0].characters).toBe('Deep');
  });

  it('detach turns the instance into a frame and unlinks copies', () => {
    const { doc, pageId, frame, label } = setup();
    createComponent(doc, [frame]);
    const inst = createInstance(doc, frame, pageId, 300, 0)!;
    detachInstance(doc, inst);
    const n = doc.getNode(inst)!;
    expect(n.type).toBe('frame');
    expect(n.componentId).toBeUndefined();
    expect(doc.getChildren(inst).every((k) => k.masterNodeId === undefined)).toBe(true);
    userEdit(doc, () => doc.updateNode(label, { characters: 'Changed' }));
    expect(doc.getChildren(inst)[0].characters).toBe('OK');
  });

  it('reset clears overrides and re-syncs', () => {
    const { doc, pageId, frame } = setup();
    createComponent(doc, [frame]);
    const inst = createInstance(doc, frame, pageId, 300, 0)!;
    const copy = doc.getChildren(inst)[0];
    userEdit(doc, () => doc.updateNode(copy.id, { characters: 'Mine', fills: [solid('#00ff00')] }));
    expect(doc.getNode(copy.id)!.overrides).toEqual(['characters', 'fills']);
    resetInstance(doc, inst);
    expect(doc.getNode(copy.id)!.characters).toBe('OK');
    expect(doc.getNode(copy.id)!.overrides).toEqual([]);
  });

  it('master change + sync is a single undo step', () => {
    const { doc, pageId, frame, label } = setup();
    createComponent(doc, [frame]);
    const inst = createInstance(doc, frame, pageId, 300, 0)!;
    doc.stopCapturing();
    userEdit(doc, () => doc.updateNode(label, { characters: 'Undo me' }));
    expect(doc.getChildren(inst)[0].characters).toBe('Undo me');
    doc.undo();
    expect(doc.getNode(label)!.characters).toBe('OK');
    expect(doc.getChildren(inst)[0].characters).toBe('OK');
  });
});
