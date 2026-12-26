import { beforeEach, describe, expect, it } from 'vitest';
import { FacetDoc, type SceneNode } from '@facet/shared';
import { useEditor } from '../../editor/state/store';
import { buildClipboardData } from '../../editor/engine/clipboard';
import { hitChain } from '../../editor/engine/hitTest';
import {
  connectorGeometry,
  createConnector,
  glueTargetAt,
  gluedEnd,
  freeEnd,
  resolveEnds,
  routeConnector,
  routeElbow,
  startConnectorSync,
} from './connectors';
import { createConnectedShape, createSection, createShape } from './actions';
import { pasteBoardData } from './clipboard';
import { shapePolygon } from './shapeGeometry';
import { setTextMeasurer } from '../../editor/engine/text';

setTextMeasurer((t) => t.length * 8);

function setup() {
  const doc = FacetDoc.create();
  const pageId = doc.getPages()[0].id;
  useEditor.getState().setDoc(doc);
  useEditor.getState().set({ pageId });
  return { doc, pageId };
}

const box = (doc: FacetDoc, pageId: string, x: number, y: number, w = 100, h = 60) =>
  createShape(doc, pageId, { x, y, width: w, height: h }, 'square');

describe('connector end resolution', () => {
  let doc: FacetDoc;
  let pageId: string;
  beforeEach(() => ({ doc, pageId } = setup()));

  it('glues to a named side and reads the node world matrix', () => {
    const a = box(doc, pageId, 0, 0);
    const b = box(doc, pageId, 300, 100);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), gluedEnd(doc, b, 'left'));
    const { start, end } = resolveEnds(doc, doc.getNode(c)!);
    expect(start.point).toEqual({ x: 100, y: 30 });
    expect(start.dir).toEqual({ x: 1, y: 0 });
    expect(end.point).toEqual({ x: 300, y: 130 });
    expect(end.dir).toEqual({ x: -1, y: 0 });
  });

  it('auto picks the side facing the other end', () => {
    const a = box(doc, pageId, 0, 0);
    const b = box(doc, pageId, 40, 300);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'auto'), gluedEnd(doc, b, 'auto'));
    const { start, end } = resolveEnds(doc, doc.getNode(c)!);
    expect(start.side).toBe('bottom');
    expect(end.side).toBe('top');
  });

  it('a free end uses its own x/y and keeps bounds = path bounds', () => {
    const a = box(doc, pageId, 0, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), freeEnd({ x: 260, y: 30 }), { lineType: 'straight' });
    const n = doc.getNode(c)!;
    expect(resolveEnds(doc, n).end.nodeId).toBeNull();
    expect({ x: n.x, y: n.y, width: n.width, height: n.height }).toEqual({ x: 100, y: 30, width: 160, height: 0 });
  });

  it('respects rotation of the target', () => {
    const a = box(doc, pageId, 0, 0, 100, 60);
    doc.updateNode(a, { rotation: 90 });
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), freeEnd({ x: 0, y: 500 }));
    const s = resolveEnds(doc, doc.getNode(c)!).start;
    expect(s.dir).toEqual({ x: 0, y: 1 }); // right side of a 90deg-rotated node faces down
  });
});

describe('routing', () => {
  const mk = (point: { x: number; y: number }, dir: { x: number; y: number }) => ({ point, dir, nodeId: 'n', side: null });

  it('straight is two points', () => {
    const g = routeConnector(mk({ x: 0, y: 0 }, { x: 1, y: 0 }), mk({ x: 100, y: 50 }, { x: -1, y: 0 }), 'straight');
    expect(g.anchors).toEqual([{ x: 0, y: 0 }, { x: 100, y: 50 }]);
  });

  it('elbow leaves and enters perpendicular to the sides (Z route)', () => {
    const pts = routeElbow({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 200, y: 100 }, { x: -1, y: 0 });
    expect(pts).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 100 }]);
  });

  it('elbow right side to top side is a single L when ahead', () => {
    const pts = routeElbow({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 200, y: 100 }, { x: 0, y: -1 });
    expect(pts).toEqual([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }]);
  });

  it('elbow wraps around when the target is behind the exit', () => {
    const pts = routeElbow({ x: 100, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 100 }, { x: -1, y: 0 });
    expect(pts[1]).toEqual({ x: 120, y: 0 }); // first turn only after the stub
    expect(pts[pts.length - 2].x).toBe(-20); // arrives from the left of the target
    for (let i = 1; i < pts.length; i++) expect(pts[i].x === pts[i - 1].x || pts[i].y === pts[i - 1].y).toBe(true);
  });

  it('straight-aligned elbow collapses to one segment', () => {
    expect(routeElbow({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 200 }, { x: 0, y: -1 })).toEqual([{ x: 0, y: 0 }, { x: 0, y: 200 }]);
  });

  it('curved is a bezier whose controls follow the side normals', () => {
    const g = routeConnector(mk({ x: 0, y: 0 }, { x: 1, y: 0 }), mk({ x: 200, y: 100 }, { x: -1, y: 0 }), 'curved');
    expect(g.anchors).toHaveLength(4);
    expect(g.anchors[1].y).toBe(0);
    expect(g.anchors[1].x).toBeGreaterThan(0);
    expect(g.anchors[2].x).toBeLessThan(200);
    expect(g.polyline.length).toBeGreaterThan(10);
    expect(g.polyline[0]).toEqual({ x: 0, y: 0 });
    expect(g.polyline[g.polyline.length - 1].x).toBeCloseTo(200);
  });
});

describe('following', () => {
  let doc: FacetDoc;
  let pageId: string;
  let stop: () => void;
  beforeEach(() => {
    ({ doc, pageId } = setup());
    stop = startConnectorSync(doc);
    return () => stop();
  });

  it('follows when an attached node moves, in the same undo step', () => {
    const a = box(doc, pageId, 0, 0);
    const b = box(doc, pageId, 300, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), gluedEnd(doc, b, 'left'), { lineType: 'straight' });
    doc.stopCapturing();
    doc.updateNode(b, { x: 300, y: 200 });
    const n = doc.getNode(c)!;
    expect(n.connectorEnd).toMatchObject({ nodeId: b, x: 300, y: 230 });
    expect(n.height).toBe(200);
    doc.undo();
    expect(doc.getNode(b)!.y).toBe(0);
    expect(doc.getNode(c)!.connectorEnd!.y).toBe(30);
    expect(doc.getNode(c)!.height).toBe(0);
  });

  it('follows a resize', () => {
    const a = box(doc, pageId, 0, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'bottom'), freeEnd({ x: 50, y: 300 }), { lineType: 'straight' });
    doc.updateNode(a, { height: 160 });
    expect(doc.getNode(c)!.connectorStart!.y).toBe(160);
  });

  it('follows a section move through the world matrix', () => {
    const sec = createSection(doc, pageId, { x: 0, y: 0, width: 500, height: 300 });
    const a = createShape(doc, pageId, { x: 20, y: 20, width: 100, height: 60 }, 'square');
    expect(doc.getNode(a)!.parentId).toBe(sec);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), freeEnd({ x: 700, y: 50 }));
    doc.updateNode(sec, { x: 100, y: 100 });
    expect(doc.getNode(c)!.connectorStart).toMatchObject({ x: 220, y: 150 });
  });

  it('turns an end into a free end when its target is deleted', () => {
    const a = box(doc, pageId, 0, 0);
    const b = box(doc, pageId, 300, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), gluedEnd(doc, b, 'left'));
    doc.stopCapturing();
    doc.deleteNodes([b]);
    const n = doc.getNode(c)!;
    expect(n.connectorEnd).toMatchObject({ nodeId: null, x: 300, y: 30 });
    expect(n.connectorStart!.nodeId).toBe(a);
    doc.undo();
    expect(doc.getNode(b)).toBeTruthy();
    expect(doc.getNode(c)!.connectorEnd!.nodeId).toBe(b);
  });

  it('is idempotent: undo/redo leave connectors consistent', () => {
    const a = box(doc, pageId, 0, 0);
    const b = box(doc, pageId, 300, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), gluedEnd(doc, b, 'left'));
    doc.stopCapturing();
    doc.updateNode(a, { x: -50 });
    doc.undo();
    doc.redo();
    expect(doc.getNode(c)!.connectorStart!.x).toBe(50);
    expect(doc.undoManager.redoStack.length).toBe(0);
  });

  it('dragging a connector alone detaches and translates it', () => {
    const a = box(doc, pageId, 0, 0);
    const b = box(doc, pageId, 300, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), gluedEnd(doc, b, 'left'), { lineType: 'straight' });
    doc.stopCapturing();
    doc.updateNode(c, { x: doc.getNode(c)!.x + 10, y: doc.getNode(c)!.y + 40 });
    const n = doc.getNode(c)!;
    expect(n.connectorStart).toMatchObject({ nodeId: null, x: 110, y: 70 });
    expect(n.connectorEnd).toMatchObject({ nodeId: null, x: 310, y: 70 });
  });
});

describe('sections', () => {
  it('adopts nodes fully inside, not those only overlapping; children keep world position', () => {
    const { doc, pageId } = setup();
    const inside = box(doc, pageId, 50, 50);
    const partial = box(doc, pageId, 450, 50);
    const sec = createSection(doc, pageId, { x: 0, y: 0, width: 500, height: 300 });
    expect(doc.getNode(inside)!.parentId).toBe(sec);
    expect(doc.getNode(partial)!.parentId).toBe(pageId);
    expect(doc.getWorldMatrix(inside).slice(4)).toEqual([50, 50]);
  });

  it('a shape drawn inside a section is created in it; children are hit before the section', () => {
    const { doc, pageId } = setup();
    const sec = createSection(doc, pageId, { x: 0, y: 0, width: 500, height: 300 });
    const s = createShape(doc, pageId, { x: 100, y: 100, width: 100, height: 60 }, 'square');
    expect(doc.getNode(s)!.parentId).toBe(sec);
    expect(hitChain(doc, pageId, { x: 120, y: 120 })).toEqual([s]);
    expect(hitChain(doc, pageId, { x: 400, y: 250 })).toBeNull(); // empty interior passes through
    expect(hitChain(doc, pageId, { x: 0, y: 150 })).toEqual([sec]); // border picks the section
  });

  it('contentsHidden hides children from hit testing', () => {
    const { doc, pageId } = setup();
    const sec = createSection(doc, pageId, { x: 0, y: 0, width: 500, height: 300 });
    createShape(doc, pageId, { x: 100, y: 100, width: 100, height: 60 }, 'square');
    doc.updateNode(sec, { contentsHidden: true });
    expect(hitChain(doc, pageId, { x: 120, y: 120 })).toBeNull();
  });
});

describe('hit testing', () => {
  it('hits connectors near their path and polygon shapes by outline', () => {
    const { doc, pageId } = setup();
    const a = box(doc, pageId, 0, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), freeEnd({ x: 300, y: 30 }), { lineType: 'straight' });
    expect(hitChain(doc, pageId, { x: 200, y: 31 })).toEqual([c]);
    expect(hitChain(doc, pageId, { x: 200, y: 60 })).toBeNull();
    const d = createShape(doc, pageId, { x: 0, y: 200, width: 100, height: 100 }, 'diamond');
    expect(hitChain(doc, pageId, { x: 50, y: 250 })).toEqual([d]);
    expect(hitChain(doc, pageId, { x: 5, y: 205 })).toBeNull();
    expect(shapePolygon('diamond', 100, 100)).toHaveLength(4);
  });

  it('glueTargetAt finds the shape under a point', () => {
    const { doc, pageId } = setup();
    const a = box(doc, pageId, 0, 0);
    expect(glueTargetAt(doc, pageId, { x: 50, y: 30 }, 0)?.id).toBe(a);
    expect(glueTargetAt(doc, pageId, { x: 500, y: 500 }, 0)).toBeNull();
  });
});

describe('createConnectedShape', () => {
  it('creates the shape at the free end, glues, selects, edits, and clears the picker', () => {
    const { doc, pageId } = setup();
    const a = box(doc, pageId, 0, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), freeEnd({ x: 300, y: 30 }));
    useEditor.getState().set({ shapePicker: { x: 10, y: 10, connectorId: c } });
    const id = createConnectedShape(c, 'diamond')!;
    const s = doc.getNode(id)!;
    expect(s.shapeType).toBe('diamond');
    expect(s.x).toBe(300); // facing (left) side touches the drop point
    expect(s.y).toBe(30 - 50);
    const n = doc.getNode(c)!;
    expect(n.connectorEnd).toMatchObject({ nodeId: id, side: 'left' });
    const st = useEditor.getState();
    expect(st.selection).toEqual([id]);
    expect(st.editingTextId).toBe(id);
    expect(st.shapePicker).toBeNull();
    expect(connectorGeometry(doc, n).end.point).toEqual({ x: 300, y: 30 });
  });
});

describe('clipboard glue', () => {
  it('pasting shapes and their connector keeps the copy glued to the copies', () => {
    const { doc, pageId } = setup();
    const a = box(doc, pageId, 0, 0);
    const b = box(doc, pageId, 300, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), gluedEnd(doc, b, 'left'));
    const data = buildClipboardData(doc, [a, b, c])!;
    const roots = pasteBoardData(doc, data, pageId, { x: 0, y: 200 });
    const copies = roots.map((id) => doc.getNode(id)!);
    const cc = copies.find((n) => n.type === 'connector')!;
    const shapes = copies.filter((n) => n.type === 'shape');
    expect(shapes).toHaveLength(2);
    expect(cc.connectorStart!.nodeId).not.toBe(a);
    expect(shapes.map((s) => s.id)).toContain(cc.connectorStart!.nodeId);
    expect(shapes.map((s) => s.id)).toContain(cc.connectorEnd!.nodeId);
    expect(cc.y).toBe(230);
    expect(doc.getNode(c)!.connectorStart!.nodeId).toBe(a);
  });

  it('a pasted connector whose shapes were not copied becomes free', () => {
    const { doc, pageId } = setup();
    const a = box(doc, pageId, 0, 0);
    const c = createConnector(doc, pageId, gluedEnd(doc, a, 'right'), freeEnd({ x: 300, y: 30 }));
    const data = buildClipboardData(doc, [c])!;
    const [id] = pasteBoardData(doc, data, pageId, { x: 10, y: 10 });
    const n: SceneNode = doc.getNode(id)!;
    expect(n.connectorStart).toMatchObject({ nodeId: null, x: 110, y: 40 });
    expect(n.connectorEnd).toMatchObject({ nodeId: null, x: 310, y: 40 });
  });
});
