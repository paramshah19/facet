import { describe, expect, it } from 'vitest';
import { FacetDoc } from '@facet/shared';
import {
  BoardError,
  addConnectors,
  addSections,
  addShapes,
  addStickies,
  deleteNodes,
  resolveColor,
  summarize,
  updateNode,
} from './board';

const fresh = () => FacetDoc.create();
const page = (d: FacetDoc) => d.getPages()[0];

describe('colours', () => {
  it('accepts palette names, 6 and 3 digit hex, and rejects the rest', () => {
    expect(resolveColor('Yellow')).toBe('#ffe299');
    expect(resolveColor('#ABCDEF')).toBe('#abcdef');
    expect(resolveColor('#fa0')).toBe('#ffaa00');
    expect(resolveColor(undefined)).toBeUndefined();
    expect(() => resolveColor('chartreuse')).toThrow(BoardError);
    expect(() => resolveColor('red; drop table')).toThrow(BoardError);
  });
});

describe('stickies', () => {
  it('adds notes with text, colour and the author "Claude"', () => {
    const d = fresh();
    const [id] = addStickies(d, undefined, [{ text: 'Idea', color: 'blue' }]);
    const n = d.getNode(id)!;
    expect(n.type).toBe('sticky');
    expect(n.characters).toBe('Idea');
    expect(n.authorName).toBe('Claude');
    expect(n.fills?.[0]).toMatchObject({ type: 'solid', color: '#b3e1ff' });
    expect(n.parentId).toBe(page(d).id);
  });

  it('auto places a batch in a grid with no overlaps, and the next batch goes below the first', () => {
    const d = fresh();
    const first = addStickies(d, undefined, Array.from({ length: 6 }, (_, i) => ({ text: `a${i}` })));
    const boxes = first.map((id) => d.getNode(id)!);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap).toBe(false);
      }
    }
    const [next] = addStickies(d, undefined, [{ text: 'later' }]);
    const bottom = Math.max(...boxes.map((b) => b.y + b.height));
    expect(d.getNode(next)!.y).toBeGreaterThan(bottom);
  });

  it('uses the position you give', () => {
    const d = fresh();
    const [id] = addStickies(d, undefined, [{ text: 'here', x: 500, y: 300 }]);
    expect(d.getNode(id)).toMatchObject({ x: 500, y: 300 });
  });

  it('validates before changing anything', () => {
    const d = fresh();
    expect(() => addStickies(d, undefined, [{ text: 'ok' }, { text: 'bad', color: 'nope' }])).toThrow(/Unknown colour/);
    expect(() => addStickies(d, undefined, [])).toThrow(/at least one/);
    expect(() => addStickies(d, undefined, [{ text: 'x'.repeat(2001) }])).toThrow(/too long/);
    expect(() => addStickies(d, undefined, Array.from({ length: 101 }, () => ({ text: 'a' })))).toThrow(/Too many/);
    expect(() => addStickies(d, 'missing-page', [{ text: 'a' }])).toThrow(/No page/);
    expect(summarize(d).nodes).toHaveLength(0);
  });

  it('puts notes inside a section, measured from its corner', () => {
    const d = fresh();
    const [sec] = addSections(d, undefined, [{ title: 'Todo', x: 1000, y: 1000 }]);
    const [id] = addStickies(d, undefined, [{ text: 'inside', section: sec }]);
    const s = summarize(d);
    const note = s.nodes.find((n) => n.id === id)!;
    expect(note.section).toBe(sec);
    expect(note.x).toBeGreaterThanOrEqual(1000);
    expect(note.y).toBeGreaterThanOrEqual(1000);
    expect(() => addStickies(d, undefined, [{ text: 'x', section: 'nope' }])).toThrow(/not a section/);
  });
});

describe('shapes and sections', () => {
  it('adds shapes with a label and type, rejects unknown types', () => {
    const d = fresh();
    const [id] = addShapes(d, undefined, [{ text: 'Start', shapeType: 'ellipse', color: 'green', width: 200, height: 80 }]);
    expect(d.getNode(id)).toMatchObject({ type: 'shape', shapeType: 'ellipse', characters: 'Start', width: 200, height: 80 });
    expect(() => addShapes(d, undefined, [{ shapeType: 'blob' as never }])).toThrow(/Unknown shape/);
  });

  it('stacks new sections below existing ones', () => {
    const d = fresh();
    const [a] = addSections(d, undefined, [{ title: 'One' }]);
    const [b] = addSections(d, undefined, [{ title: 'Two' }]);
    expect(d.getNode(b)!.y).toBeGreaterThan(d.getNode(a)!.y + d.getNode(a)!.height);
    expect(d.getNode(b)!.name).toBe('Two');
  });
});

describe('connectors', () => {
  it('glues an arrow to two items and keeps it attached', () => {
    const d = fresh();
    const [a, b] = addShapes(d, undefined, [{ text: 'A', x: 0, y: 0 }, { text: 'B', x: 400, y: 0 }]);
    const [c] = addConnectors(d, undefined, [{ from: a, to: b, label: 'then' }]);
    const n = d.getNode(c)!;
    expect(n.type).toBe('connector');
    expect(n.connectorStart?.nodeId).toBe(a);
    expect(n.connectorEnd?.nodeId).toBe(b);
    expect(n.characters).toBe('then');
    expect(n.connectorStart!.side).toBe('right'); // A's right side faces B
    expect(n.connectorEnd!.side).toBe('left');
    expect(n.width).toBeGreaterThan(100);
  });

  it('attaches to the sides you choose, so a loop can route around other items', () => {
    const d = fresh();
    const [a, b] = addShapes(d, undefined, [{ text: 'A', x: 0, y: 0 }, { text: 'B', x: 400, y: 0 }]);
    const [c] = addConnectors(d, undefined, [{ from: b, to: a, fromSide: 'bottom', toSide: 'bottom', lineType: 'elbow' }]);
    const n = d.getNode(c)!;
    expect(n.connectorStart!.side).toBe('bottom');
    expect(n.connectorEnd!.side).toBe('bottom');
    expect(n.height).toBeGreaterThan(0);
  });

  it('refuses unknown ids, the same id twice, and non-attachable things', () => {
    const d = fresh();
    const [a] = addShapes(d, undefined, [{ text: 'A' }]);
    const [sec] = addSections(d, undefined, [{ title: 'S' }]);
    expect(() => addConnectors(d, undefined, [{ from: a, to: 'ghost' }])).toThrow(/cannot attach/);
    expect(() => addConnectors(d, undefined, [{ from: a, to: a }])).toThrow(/two different/);
    expect(() => addConnectors(d, undefined, [{ from: a, to: sec }])).toThrow(/cannot attach/);
  });
});

describe('update and delete', () => {
  it('changes text, colour, position and size', () => {
    const d = fresh();
    const [id] = addStickies(d, undefined, [{ text: 'old' }]);
    updateNode(d, id, { text: 'new', color: 'pink', x: 10, y: 20, width: 300 });
    expect(d.getNode(id)).toMatchObject({ characters: 'new', x: 10, y: 20, width: 300 });
    expect(d.getNode(id)!.fills?.[0]).toMatchObject({ color: '#ffbde0' });
  });

  it('renames a section with "title" and refuses mismatched fields', () => {
    const d = fresh();
    const [sec] = addSections(d, undefined, [{ title: 'Old' }]);
    const [note] = addStickies(d, undefined, [{ text: 'n' }]);
    updateNode(d, sec, { title: 'New' });
    expect(d.getNode(sec)!.name).toBe('New');
    expect(() => updateNode(d, sec, { text: 'x' })).toThrow(/title/);
    expect(() => updateNode(d, note, { title: 'x' })).toThrow(/Only sections/);
    expect(() => updateNode(d, note, {})).toThrow(/Nothing to change/);
    expect(() => updateNode(d, 'ghost', { text: 'x' })).toThrow(/not a sticky/);
    expect(() => updateNode(d, page(d).id, { text: 'x' })).toThrow(BoardError);
  });

  it('deleting an item also removes arrows attached to it; deleting a section removes its contents', () => {
    const d = fresh();
    const [a, b] = addShapes(d, undefined, [{ text: 'A' }, { text: 'B' }]);
    const [c] = addConnectors(d, undefined, [{ from: a, to: b }]);
    const res = deleteNodes(d, [a]);
    expect(res.deleted).toEqual(expect.arrayContaining([a, c]));
    expect(d.has(a)).toBe(false);
    expect(d.has(c)).toBe(false);
    expect(d.has(b)).toBe(true);

    const [sec] = addSections(d, undefined, [{ title: 'S' }]);
    const [inside] = addStickies(d, undefined, [{ text: 'in', section: sec }]);
    deleteNodes(d, [sec]);
    expect(d.has(inside)).toBe(false);
  });

  it('refuses to delete pages, the document root, or unknown ids', () => {
    const d = fresh();
    expect(() => deleteNodes(d, [page(d).id])).toThrow(BoardError);
    expect(() => deleteNodes(d, ['root'])).toThrow(BoardError);
    expect(() => deleteNodes(d, ['ghost'])).toThrow(BoardError);
    expect(d.getPages()).toHaveLength(1);
  });
});

describe('summarize', () => {
  it('reports counts, text, colours and what each arrow joins', () => {
    const d = fresh();
    const [s1] = addStickies(d, undefined, [{ text: 'hello', color: 'green' }]);
    const [sh] = addShapes(d, undefined, [{ text: 'box' }]);
    addConnectors(d, undefined, [{ from: s1, to: sh }]);
    const s = summarize(d);
    expect(s.counts).toEqual({ sticky: 1, shape: 1, connector: 1 });
    const note = s.nodes.find((n) => n.id === s1)!;
    expect(note).toMatchObject({ text: 'hello', color: '#b4efc4', width: 240 });
    const arrow = s.nodes.find((n) => n.type === 'connector')!;
    expect(arrow).toMatchObject({ from: s1, to: sh });
  });
});
