// Everything drawn above the canvas for collaboration: remote cursors and selections, comment pins and
// popovers, follow/notice banners. The layer itself ignores pointer events (the canvas keeps them); the
// listeners below are attached to the canvas host, which receives the canvas events by bubbling.
import { useEffect, useRef } from 'react';
import { apply, type FacetDoc } from '@facet/shared';
import { frameAt } from '../editor/engine/actions';
import { pageToScreen, screenToPage } from '../editor/engine/viewport';
import { useEditor } from '../editor/state/store';
import { ConnectionArrows } from '../prototype/ConnectionArrows';
import { anchorFor } from './comments';
import { CommentPins, ComposerPopover, ThreadPopover } from './CommentUI';
import { setLocalCursor } from './presence';
import { useCollab, type Peer } from './store';

const FATAL_TEXT: Record<number, string> = {
  4401: 'You are signed out. Sign in again to keep working.',
  4403: 'Your access to this file was removed.',
  4404: 'This file is no longer available.',
};

function RemoteCursor({ peer, x, y }: { peer: Peer; x: number; y: number }) {
  return (
    <div className="collab-cursor" data-testid="remote-cursor" data-user={peer.user.name} style={{ transform: `translate(${x}px, ${y}px)` }}>
      <svg width="16" height="20" viewBox="0 0 16 20" aria-hidden="true">
        <path d="M1.5 1.2 14 9.6 8 10.6 5 17.6z" fill={peer.user.color} stroke="#fff" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
      <span className="collab-cursor-label" style={{ background: peer.user.color }}>
        {peer.user.name}
      </span>
    </div>
  );
}

function RemoteSelections({ doc, peers }: { doc: FacetDoc; peers: Peer[] }) {
  const viewport = useEditor((s) => s.viewport);
  useEditor((s) => s.docVersion); // node moves redraw the outlines
  const pageId = useEditor((s) => s.pageId);
  const shapes: { key: string; color: string; points: string; label: { x: number; y: number; name: string } }[] = [];
  for (const peer of peers) {
    if (peer.pageId !== pageId) continue;
    for (const id of peer.selection) {
      const n = doc.getNode(id);
      if (!n || doc.getPageOf(id)?.id !== pageId) continue;
      const m = doc.getWorldMatrix(id);
      const pts = [
        { x: 0, y: 0 },
        { x: n.width, y: 0 },
        { x: n.width, y: n.height },
        { x: 0, y: n.height },
      ].map((c) => pageToScreen(viewport, apply(m, c)));
      shapes.push({
        key: `${peer.clientId}:${id}`,
        color: peer.user.color,
        points: pts.map((p) => `${p.x},${p.y}`).join(' '),
        label: { x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)), name: peer.user.name },
      });
    }
  }
  if (!shapes.length) return null;
  return (
    <svg className="collab-selections" aria-hidden="true">
      {shapes.map((s) => (
        <g key={s.key} data-testid="remote-selection">
          <polygon points={s.points} fill={s.color} fillOpacity={0.07} stroke={s.color} strokeWidth={1.5} />
        </g>
      ))}
    </svg>
  );
}

/** Pointer + keyboard plumbing for presence and the comment tool. */
function useCanvasHost(rootRef: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const host = rootRef.current?.closest('.ed-canvas') as HTMLElement | null;
    if (!host) return;
    let space = false;
    const toPage = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      return screenToPage(useEditor.getState().viewport, { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    const move = (e: PointerEvent) => setLocalCursor(toPage(e));
    const leave = () => setLocalCursor(null);
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || space || !(e.target instanceof HTMLCanvasElement)) return;
      const st = useEditor.getState();
      const c = useCollab.getState();
      if (st.tool !== 'comment') {
        if (c.activeThreadId || c.composer) c.set({ activeThreadId: null, composer: null });
        return;
      }
      if (!st.doc || !st.pageId) return;
      const p = toPage(e);
      const a = anchorFor(st.doc, frameAt(st.doc, st.pageId, p), p);
      c.set({ composer: { pageId: st.pageId, nodeId: a.nodeId, x: a.x, y: a.y, px: p.x, py: p.y }, activeThreadId: null });
    };
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Space') space = e.type === 'keydown';
      if (e.type !== 'keydown' || e.key !== 'Escape') return;
      const c = useCollab.getState();
      if (c.composer || c.activeThreadId) c.set({ composer: null, activeThreadId: null });
      else if (useEditor.getState().tool === 'comment') useEditor.getState().setTool('move');
    };
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    host.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    return () => {
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
      host.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
    };
  }, [rootRef]);
}

export function CanvasOverlays() {
  const rootRef = useRef<HTMLDivElement>(null);
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const viewport = useEditor((s) => s.viewport);
  const rightTab = useEditor((s) => s.rightTab);
  const tool = useEditor((s) => s.tool);
  const peers = useCollab((s) => s.peers);
  const followingId = useCollab((s) => s.followingId);
  const fatal = useCollab((s) => s.fatal);
  const notice = useCollab((s) => s.notice);
  useCanvasHost(rootRef);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => useCollab.getState().set({ notice: null }), 3500);
    return () => clearTimeout(t);
  }, [notice]);
  // leaving the comment tool abandons a half-written comment
  useEffect(() => {
    if (tool !== 'comment') useCollab.getState().set({ composer: null });
  }, [tool]);

  const followed = followingId ? peers.find((p) => p.user.id === followingId) : null;
  return (
    <div className="collab-layer" ref={rootRef}>
      {doc && <RemoteSelections doc={doc} peers={peers} />}
      {doc && rightTab === 'prototype' && <ConnectionArrows doc={doc} />}
      {doc && <CommentPins doc={doc} />}
      {doc && <ThreadPopover doc={doc} />}
      {doc && <ComposerPopover doc={doc} />}
      {peers
        .filter((p) => p.pageId === pageId && p.cursor)
        .map((p) => {
          const s = pageToScreen(viewport, p.cursor!);
          return <RemoteCursor key={p.clientId} peer={p} x={s.x} y={s.y} />;
        })}
      {followed && (
        <div className="collab-banner" style={{ borderColor: followed.user.color }} role="status">
          <span>Following {followed.user.name}</span>
          <button className="collab-btn" onClick={() => useCollab.getState().set({ followingId: null })}>
            Stop
          </button>
        </div>
      )}
      {fatal !== null && (
        <div className="collab-banner collab-banner-error" role="alert">
          {FATAL_TEXT[fatal] ?? 'Disconnected from the server.'}
        </div>
      )}
      {notice && (
        <div className="collab-toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
