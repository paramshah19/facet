// Comment model helpers: threads, anchoring, filtering. Pure functions over FacetDoc / Comment.
import { apply, invert, newId, type Comment, type FacetDoc, type Point } from '@facet/shared';
import { useEffect, useState } from 'react';

export const MAX_COMMENT_LENGTH = 4000;

export interface Thread {
  root: Comment;
  replies: Comment[];
}

export type CommentFilter = 'open' | 'resolved' | 'all';

/** All comments as a list (unordered). */
export function allComments(doc: FacetDoc): Comment[] {
  return [...doc.comments.values()];
}

/** Threads sorted by creation time (oldest first); replies sorted too. Orphan replies are dropped. */
export function buildThreads(comments: readonly Comment[]): Thread[] {
  const roots = comments.filter((c) => c.parentId === null);
  const byParent = new Map<string, Comment[]>();
  for (const c of comments) {
    if (c.parentId === null) continue;
    const list = byParent.get(c.parentId) ?? [];
    list.push(c);
    byParent.set(c.parentId, list);
  }
  return roots
    .map((root) => ({ root, replies: (byParent.get(root.id) ?? []).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)) }))
    .sort((a, b) => a.root.createdAt - b.root.createdAt || (a.root.id < b.root.id ? -1 : 1));
}

export function filterThreads(
  threads: readonly Thread[],
  opts: { status: CommentFilter; pageId?: string | null },
): Thread[] {
  return threads.filter((t) => {
    if (opts.pageId && t.root.pageId !== opts.pageId) return false;
    if (opts.status === 'open') return !t.root.resolved;
    if (opts.status === 'resolved') return t.root.resolved;
    return true;
  });
}

/** Page-space position of a comment pin. Node-anchored pins follow their node; missing nodes fall back to the stored point. */
export function pinPagePoint(doc: FacetDoc, c: Comment): Point {
  if (c.nodeId && doc.getNode(c.nodeId)) return apply(doc.getWorldMatrix(c.nodeId), { x: c.x, y: c.y });
  return { x: c.x, y: c.y };
}

/** Anchor for a click at page point `p`: node-relative when a node is given, page coordinates otherwise. */
export function anchorFor(doc: FacetDoc, nodeId: string | null, p: Point): { nodeId: string | null; x: number; y: number } {
  if (nodeId && doc.getNode(nodeId)) {
    const local = apply(invert(doc.getWorldMatrix(nodeId)), p);
    return { nodeId, x: local.x, y: local.y };
  }
  return { nodeId: null, x: p.x, y: p.y };
}

export function newComment(init: {
  parentId: string | null;
  pageId: string;
  nodeId: string | null;
  x: number;
  y: number;
  author: { id: string; name: string };
  body: string;
  now?: number;
}): Comment {
  return {
    id: newId(),
    parentId: init.parentId,
    pageId: init.pageId,
    nodeId: init.nodeId,
    x: init.x,
    y: init.y,
    authorId: init.author.id,
    authorName: init.author.name,
    body: init.body.trim().slice(0, MAX_COMMENT_LENGTH),
    createdAt: init.now ?? Date.now(),
    editedAt: null,
    resolved: false,
  };
}

/** Subscribes to comment changes (local and remote) and returns the current threads. */
export function useThreads(doc: FacetDoc | null): Thread[] {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!doc) return;
    bump((n) => n + 1);
    return doc.subscribe((ch) => {
      // node moves shift node-anchored pins too
      if (ch.commentsChanged || ch.changedIds.size) bump((n) => n + 1);
    });
  }, [doc]);
  return doc ? buildThreads(allComments(doc)) : [];
}

const MINUTE = 60_000;
export function timeAgo(then: number, now = Date.now()): string {
  const d = Math.max(0, now - then);
  if (d < MINUTE) return 'just now';
  if (d < 60 * MINUTE) return `${Math.floor(d / MINUTE)}m ago`;
  if (d < 24 * 60 * MINUTE) return `${Math.floor(d / (60 * MINUTE))}h ago`;
  if (d < 7 * 24 * 60 * MINUTE) return `${Math.floor(d / (24 * 60 * MINUTE))}d ago`;
  return new Date(then).toLocaleDateString();
}
