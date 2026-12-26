// Presence: what we publish (cursor, selection, page, viewport), how we read what others publish
// (untrusted input), and follow mode. Presence is ephemeral awareness state, never written to the document.
import type { Awareness } from 'y-protocols/awareness';
import type { PresenceState } from '@facet/shared';
import { fitRect, visibleRect } from '../editor/engine/viewport';
import { useEditor } from '../editor/state/store';
import { useCollab, type Peer } from './store';

/** Distinct, readable-on-white cursor colors. */
export const PRESENCE_COLORS = [
  '#e5484d',
  '#f76b15',
  '#c28500',
  '#2fa37a',
  '#0ca5c9',
  '#3e63dd',
  '#8e4ec6',
  '#d6409f',
  '#5b8c00',
  '#cf4f2e',
  '#00857a',
  '#6e56cf',
];

/** Stable color for a user id (same everywhere, no coordination needed). */
export function colorForUser(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return PRESENCE_COLORS[(h >>> 0) % PRESENCE_COLORS.length];
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '';
  return (first + last).toUpperCase();
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const HEX = /^#[0-9a-f]{6}$/i;

/** Validates one awareness state from the network. Returns null when it is not a usable presence. */
export function parsePresence(raw: unknown, clientId: number, now = Date.now()): Peer | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const u = r.user as Record<string, unknown> | undefined;
  if (!u || typeof u.id !== 'string' || typeof u.name !== 'string') return null;
  const color = typeof u.color === 'string' && HEX.test(u.color) ? u.color : colorForUser(u.id);
  const c = r.cursor as Record<string, unknown> | null | undefined;
  const cx = c ? num(c.x) : null;
  const cy = c ? num(c.y) : null;
  const vp = r.viewport as Record<string, unknown> | undefined;
  const viewport =
    vp && num(vp.x) !== null && num(vp.y) !== null && num(vp.zoom) !== null && num(vp.width) !== null && num(vp.height) !== null
      ? { x: vp.x as number, y: vp.y as number, zoom: vp.zoom as number, width: vp.width as number, height: vp.height as number }
      : undefined;
  return {
    clientId,
    updatedAt: now,
    user: { id: u.id.slice(0, 64), name: u.name.slice(0, 80), color },
    pageId: typeof r.pageId === 'string' ? r.pageId : null,
    cursor: cx !== null && cy !== null ? { x: cx, y: cy } : null,
    selection: Array.isArray(r.selection) ? r.selection.filter((s): s is string => typeof s === 'string').slice(0, 200) : [],
    following: typeof r.following === 'string' ? r.following : null,
    viewport: viewport && viewport.zoom > 0 ? viewport : undefined,
  };
}

/** One entry per remote awareness client; own state excluded. */
export function readPeers(awareness: Awareness): Peer[] {
  const out: Peer[] = [];
  const now = Date.now();
  awareness.getStates().forEach((state, clientId) => {
    if (clientId === awareness.clientID) return;
    const p = parsePresence(state, clientId, now);
    if (p) out.push(p);
  });
  return out.sort((a, b) => a.clientId - b.clientId);
}

// ---------------------------------------------------------------------------------------------
// local cursor (written by the overlay's pointer listeners, published by the publisher below)

let localCursor: { x: number; y: number } | null = null;
let cursorPoke: (() => void) | null = null;

export function setLocalCursor(p: { x: number; y: number } | null): void {
  localCursor = p;
  cursorPoke?.();
}

const PUBLISH_MS = 33; // ~30 Hz

/**
 * Publishes our presence through awareness: user, current page, cursor, selection, viewport, following.
 * Throttled to ~30 Hz and skipped when nothing changed. Returns a stop function.
 */
export function startPresencePublisher(awareness: Awareness, user: { id: string; name: string }): () => void {
  const me = { id: user.id, name: user.name, color: colorForUser(user.id) };
  let last = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastAt = 0;

  const build = (): PresenceState => {
    const s = useEditor.getState();
    const c = useCollab.getState();
    return {
      user: me,
      pageId: s.pageId,
      cursor: localCursor ? { x: round(localCursor.x), y: round(localCursor.y) } : null,
      selection: s.selection.slice(0, 200),
      following: c.followingId,
      viewport: {
        x: round(s.viewport.x),
        y: round(s.viewport.y),
        zoom: Math.round(s.viewport.zoom * 10_000) / 10_000,
        width: Math.round(s.canvasSize.width),
        height: Math.round(s.canvasSize.height),
      },
    };
  };
  const publish = () => {
    timer = null;
    lastAt = Date.now();
    const state = build();
    const key = JSON.stringify(state);
    if (key === last) return;
    last = key;
    awareness.setLocalState(state);
  };
  const poke = () => {
    if (timer) return;
    const wait = Math.max(0, lastAt + PUBLISH_MS - Date.now());
    timer = setTimeout(publish, wait);
  };
  cursorPoke = poke;
  const offEditor = useEditor.subscribe((s, p) => {
    if (s.selection !== p.selection || s.pageId !== p.pageId || s.viewport !== p.viewport || s.canvasSize !== p.canvasSize) poke();
  });
  const offCollab = useCollab.subscribe((s, p) => {
    if (s.followingId !== p.followingId) poke();
  });
  publish();
  // awareness expires states it has not heard from in 30 s; it renews the local clock on its own
  return () => {
    if (timer) clearTimeout(timer);
    offEditor();
    offCollab();
    if (cursorPoke === poke) cursorPoke = null;
    localCursor = null;
  };
}

const round = (n: number) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------------------------------------
// follow mode

/** Viewport (our canvas size) that shows the same page rectangle as `peer` sees. */
export function viewportToFollow(peer: PresenceState, canvas: { width: number; height: number }) {
  if (!peer.viewport) return null;
  const rect = visibleRect({ x: peer.viewport.x, y: peer.viewport.y, zoom: peer.viewport.zoom }, peer.viewport.width, peer.viewport.height);
  return fitRect(rect, canvas.width, canvas.height, 0, 256);
}

const same = (a: { x: number; y: number; zoom: number }, b: { x: number; y: number; zoom: number }) =>
  Math.abs(a.x - b.x) < 0.75 && Math.abs(a.y - b.y) < 0.75 && Math.abs(a.zoom / b.zoom - 1) < 0.002;

/**
 * While `followingId` is set, mirrors that user's page and viewport. Any viewport change we did not
 * make ourselves (wheel, pan, zoom shortcut) ends following; so does the followed user leaving.
 */
export function startFollowing(): () => void {
  let applied: { x: number; y: number; zoom: number } | null = null;
  let applying = false;
  const apply = () => {
    const c = useCollab.getState();
    if (!c.followingId) {
      applied = null;
      return;
    }
    const peer = c.peers.find((p) => p.user.id === c.followingId);
    if (!peer) {
      c.set({ followingId: null });
      return;
    }
    applying = true;
    try {
      const ed = useEditor.getState();
      if (peer.pageId && peer.pageId !== ed.pageId && ed.doc?.getNode(peer.pageId)) ed.setPage(peer.pageId);
      const v = viewportToFollow(peer, useEditor.getState().canvasSize);
      if (!v) return;
      applied = v;
      if (!same(useEditor.getState().viewport, v)) useEditor.getState().setViewport(v);
    } finally {
      applying = false;
    }
  };
  const offCollab = useCollab.subscribe((s, p) => {
    if (s.followingId !== p.followingId || s.peers !== p.peers) apply();
  });
  const offEditor = useEditor.subscribe((s, p) => {
    if (s.viewport === p.viewport || applying) return;
    const c = useCollab.getState();
    if (!c.followingId) return;
    if (applied && same(s.viewport, applied)) return; // our own doing
    c.set({ followingId: null });
  });
  return () => {
    offCollab();
    offEditor();
  };
}
