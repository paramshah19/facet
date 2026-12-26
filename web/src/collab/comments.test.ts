import { describe, expect, it } from 'vitest';
import { FacetDoc } from '@facet/shared';
import { anchorFor, buildThreads, filterThreads, newComment, pinPagePoint, timeAgo } from './comments';
import { colorForUser, parsePresence, PRESENCE_COLORS, viewportToFollow } from './presence';

const author = { id: 'u1', name: 'Ada' };

describe('comments', () => {
  it('groups replies under roots in time order and filters', () => {
    const r1 = newComment({ parentId: null, pageId: 'p', nodeId: null, x: 0, y: 0, author, body: 'one', now: 1 });
    const r2 = { ...newComment({ parentId: null, pageId: 'q', nodeId: null, x: 0, y: 0, author, body: 'two', now: 2 }), resolved: true };
    const re2 = newComment({ parentId: r1.id, pageId: 'p', nodeId: null, x: 0, y: 0, author, body: 'late', now: 9 });
    const re1 = newComment({ parentId: r1.id, pageId: 'p', nodeId: null, x: 0, y: 0, author, body: 'early', now: 5 });
    const orphan = newComment({ parentId: 'gone', pageId: 'p', nodeId: null, x: 0, y: 0, author, body: 'x', now: 3 });
    const threads = buildThreads([re2, r2, orphan, r1, re1]);
    expect(threads.map((t) => t.root.body)).toEqual(['one', 'two']);
    expect(threads[0].replies.map((c) => c.body)).toEqual(['early', 'late']);
    expect(filterThreads(threads, { status: 'open' }).length).toBe(1);
    expect(filterThreads(threads, { status: 'resolved' })[0].root.id).toBe(r2.id);
    expect(filterThreads(threads, { status: 'all', pageId: 'q' }).length).toBe(1);
  });

  it('trims bodies and caps length', () => {
    const c = newComment({ parentId: null, pageId: 'p', nodeId: null, x: 0, y: 0, author, body: `  ${'a'.repeat(5000)}  ` });
    expect(c.body.length).toBe(4000);
  });

  it('anchors pins to nodes and follows them when the node moves', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const frame = doc.createNode({ type: 'frame', parentId: page, x: 100, y: 50, width: 200, height: 200 });
    const a = anchorFor(doc, frame, { x: 130, y: 90 });
    expect(a).toEqual({ nodeId: frame, x: 30, y: 40 });
    const c = newComment({ parentId: null, pageId: page, nodeId: a.nodeId, x: a.x, y: a.y, author, body: 'hi' });
    doc.setComment(c);
    expect(pinPagePoint(doc, c)).toEqual({ x: 130, y: 90 });
    doc.updateNode(frame, { x: 300 });
    expect(pinPagePoint(doc, c)).toEqual({ x: 330, y: 90 });
    doc.deleteNodes([frame]);
    expect(pinPagePoint(doc, c)).toEqual({ x: 30, y: 40 }); // falls back to the stored point
  });

  it('delete removes replies and comments sync as non-undoable', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const root = newComment({ parentId: null, pageId: page, nodeId: null, x: 0, y: 0, author, body: 'r' });
    doc.setComment(root);
    doc.setComment(newComment({ parentId: root.id, pageId: page, nodeId: null, x: 0, y: 0, author, body: 'x' }));
    doc.undo();
    expect(doc.comments.size).toBe(2);
    doc.deleteComment(root.id);
    expect(doc.comments.size).toBe(0);
  });

  it('formats relative time', () => {
    expect(timeAgo(1000, 1000 + 30_000)).toBe('just now');
    expect(timeAgo(0, 5 * 60_000)).toBe('5m ago');
    expect(timeAgo(0, 3 * 3_600_000)).toBe('3h ago');
    expect(timeAgo(0, 2 * 86_400_000)).toBe('2d ago');
  });
});

describe('presence', () => {
  it('derives a stable palette color from the id', () => {
    expect(colorForUser('abc')).toBe(colorForUser('abc'));
    expect(PRESENCE_COLORS).toContain(colorForUser('someone-else'));
  });

  it('validates untrusted awareness state', () => {
    expect(parsePresence(null, 1)).toBeNull();
    expect(parsePresence({ user: { id: 1, name: 'x' } }, 1)).toBeNull();
    const p = parsePresence(
      {
        user: { id: 'u', name: 'N', color: 'javascript:alert(1)' },
        pageId: 5,
        cursor: { x: 'a', y: 2 },
        selection: ['a', 7, 'b'],
        viewport: { x: 0, y: 0, zoom: 0, width: 1, height: 1 },
      },
      4,
    )!;
    expect(p.user.color).toBe(colorForUser('u'));
    expect(p.pageId).toBeNull();
    expect(p.cursor).toBeNull();
    expect(p.selection).toEqual(['a', 'b']);
    expect(p.viewport).toBeUndefined();
  });

  it('computes the viewport that shows the followed rectangle', () => {
    // peer sees page rect x:0..400, y:0..300 at zoom 2 on an 800x600 canvas
    const v = viewportToFollow(
      { user: { id: 'u', name: 'N', color: '#000000' }, pageId: 'p', cursor: null, selection: [], viewport: { x: 0, y: 0, zoom: 2, width: 800, height: 600 } },
      { width: 400, height: 300 },
    )!;
    expect(v.zoom).toBeCloseTo(1);
    expect(v.x).toBeCloseTo(0);
    expect(v.y).toBeCloseTo(0);
  });
});
