// Realtime sync server (Collaboration workstream). One in-memory Y.Doc per open file ("room").
//
// Guarantees:
// - Every client update is applied to the room doc, broadcast to the other clients and persisted through
//   `deps.saveUpdate` (merge, never overwrite) at most `saveMaxWaitMs` later, and on last disconnect / shutdown.
// - Clients learn their updates are stored through ack messages (see protocol.ts), so "Saved" means persisted.
// - Viewers are read-only: their sync step 2 / update messages are dropped; awareness (presence) is allowed.
// - Presence identity is stamped by the server from the session, and a client can only touch awareness entries
//   it created. Entries of a closed socket are removed and broadcast.
// - Dead sockets are found by ping/pong and terminated. Shutdown flushes rooms and closes with 1001 so clients
//   reconnect (with jittered backoff) to the next process.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { Role, User } from '@facet/shared';
import { computeRestoreUpdate } from '../content';
import type { CollabDeps } from './deps';
import {
  CLOSE_BAD_MESSAGE,
  CLOSE_FORBIDDEN,
  CLOSE_GOING_AWAY,
  CLOSE_INTERNAL,
  CLOSE_NOT_FOUND,
  CLOSE_TOO_BIG,
  CLOSE_UNAUTHORIZED,
  MSG_ACK_REQUEST,
  MSG_AWARENESS,
  MSG_SYNC,
  decodeAwarenessUpdate,
  encodeAck,
  encodeAwarenessMessage,
  encodeAwarenessUpdate,
  encodeRole,
  stampIdentity,
} from './protocol';

export type { CollabDeps } from './deps';

/** Tunables. Tests may change them before building the app. */
export const collabConfig = {
  /** Trailing debounce for persisting. */
  saveDebounceMs: 400,
  /** Upper bound between the first unsaved update and its persistence. */
  saveMaxWaitMs: 2000,
  pingIntervalMs: 30_000,
  /** Largest accepted message (a client's first sync after a long offline session can be big). */
  maxMessageBytes: 16 * 1024 * 1024,
  maxAwarenessBytes: 64 * 1024,
  /** How long a role check stays valid before an editor's write re-checks it. */
  roleRecheckMs: 5000,
  /** Viewers may only write comments: largest accepted update and how many per window. */
  viewerMaxUpdateBytes: 64 * 1024,
  viewerMaxWrites: 30,
  viewerWindowMs: 10_000,
};

const RESTORE_ORIGIN = 'facet-restore';
const LOAD_ORIGIN = 'facet-load';
const EXTERNAL_ORIGIN = 'facet-external';

interface Conn {
  socket: WebSocket;
  user: User;
  role: Role;
  roleCheckedAt: number;
  alive: boolean;
  /** Awareness client ids this socket published. */
  clientIds: Set<number>;
  /** Latest ack-request seq waiting for the next persist. */
  ackWanted: number | null;
  /** Viewer comment writes seen in the current rate window. */
  viewerWrites: { windowStart: number; count: number };
}

class Room {
  readonly doc = new Y.Doc();
  readonly awareness: awarenessProtocol.Awareness;
  readonly conns = new Map<WebSocket, Conn>();
  /** Unsaved updates since the last persist. */
  private pending: Uint8Array[] = [];
  private lastWriter: string | null = null;
  private firstPendingAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** awareness client id → owning socket */
  readonly owners = new Map<number, WebSocket>();

  constructor(
    readonly fileId: string,
    state: Uint8Array,
    private readonly server: CollabServer,
  ) {
    Y.applyUpdate(this.doc, state, LOAD_ORIGIN);
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalState(null);
    this.doc.on('update', (update: Uint8Array, origin: unknown) => this.onDocUpdate(update, origin));
    this.awareness.on(
      'update',
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        const changed = [...added, ...updated, ...removed];
        if (!changed.length) return;
        const msg = encodeAwarenessMessage(awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed));
        for (const c of this.conns.values()) if (c.socket !== origin) send(c.socket, msg);
      },
    );
  }

  private onDocUpdate(update: Uint8Array, origin: unknown): void {
    if (origin === LOAD_ORIGIN) return;
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_SYNC);
    syncProtocol.writeUpdate(e, update);
    const msg = encoding.toUint8Array(e);
    for (const c of this.conns.values()) if (c.socket !== origin) send(c.socket, msg);
    // restore updates are already stored by the backend
    if (origin === RESTORE_ORIGIN) return;
    const conn = typeof origin === 'object' && origin ? this.conns.get(origin as WebSocket) : undefined;
    if (conn) this.lastWriter = conn.user.id;
    this.queueSave(update);
  }

  private queueSave(update: Uint8Array): void {
    if (!this.pending.length) this.firstPendingAt = Date.now();
    this.pending.push(update);
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(collabConfig.saveDebounceMs, this.firstPendingAt + collabConfig.saveMaxWaitMs - Date.now()));
    this.timer = setTimeout(() => this.flush(), wait);
  }

  get hasPending(): boolean {
    return this.pending.length > 0;
  }

  /** Persists pending updates, then acks every socket waiting for it. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.pending.length) {
      const update = this.pending.length === 1 ? this.pending[0] : Y.mergeUpdates(this.pending);
      try {
        this.server.deps.saveUpdate(this.fileId, update, this.lastWriter);
        this.pending = [];
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        this.server.log.error({ err, fileId: this.fileId }, 'collab: persisting update failed');
        if (status === 404) {
          // file is gone: nothing to save into
          this.pending = [];
          for (const c of this.conns.values()) c.socket.close(CLOSE_NOT_FOUND, 'File not found');
          return;
        }
        if (status === 400) this.pending = []; // never valid, retrying cannot help
        else {
          this.timer = setTimeout(() => this.flush(), 2000); // transient (e.g. database busy): retry
          return;
        }
      }
    }
    for (const c of this.conns.values()) {
      if (c.ackWanted !== null) {
        send(c.socket, encodeAck(c.ackWanted));
        c.ackWanted = null;
      }
    }
  }

  /** Applies an edit made outside a socket (the Claude connection): everyone connected sees it now, and it is saved. */
  applyExternal(update: Uint8Array, userId: string): void {
    this.lastWriter = userId;
    Y.applyUpdate(this.doc, update, EXTERNAL_ORIGIN);
    this.lastWriter = userId;
  }

  /** Applies a version restore. Unsaved in-memory edits are reverted too, so everyone ends on the snapshot. */
  applyRestore(update: Uint8Array): void {
    const target = this.server.deps.loadState(this.fileId);
    Y.applyUpdate(this.doc, update, RESTORE_ORIGIN);
    if (this.pending.length && target) {
      // edits that were not persisted yet are not covered by the restore update; undo them on top
      const fix = computeRestoreUpdate(Y.encodeStateAsUpdate(this.doc), target);
      Y.applyUpdate(this.doc, fix, 'facet-restore-fix');
    }
  }

  destroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.awareness.destroy();
    this.doc.destroy();
  }
}

function send(socket: WebSocket, msg: Uint8Array): void {
  if (socket.readyState !== socket.OPEN) return;
  try {
    socket.send(msg, { binary: true });
  } catch {
    socket.terminate();
  }
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Buffer.isBuffer(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data as Buffer[]));
  return null;
}

const canWrite = (role: Role) => role === 'owner' || role === 'editor';

type CommentValue = { authorId?: unknown } | undefined;

/** True when `update` only adds/changes/removes comments written by `userId` (see applyViewerUpdate). */
export function isCommentsOnlyUpdate(live: Y.Doc, update: Uint8Array, userId: string): boolean {
  const scratch = new Y.Doc();
  try {
    Y.applyUpdate(scratch, Y.encodeStateAsUpdate(live));
    const comments = scratch.getMap<CommentValue>('comments');
    const liveComments = live.getMap<CommentValue>('comments');
    let ok = true;
    scratch.on('afterTransaction', (tr: Y.Transaction) => {
      for (const [type, keys] of tr.changed) {
        // comment values are plain JSON, so the only type a comment write can change is the root map itself
        if ((type as unknown) !== comments) {
          ok = false;
          return;
        }
        for (const key of keys) {
          if (key === null) continue;
          const next = comments.get(key);
          const prev = liveComments.get(key);
          if (next && next.authorId !== userId) ok = false;
          if (prev && prev.authorId !== userId) ok = false;
        }
      }
    });
    Y.applyUpdate(scratch, update);
    const store = scratch.store as unknown as { pendingStructs: unknown; pendingDs: unknown };
    if (store.pendingStructs || store.pendingDs) return false;
    return ok;
  } catch {
    return false;
  } finally {
    scratch.destroy();
  }
}

export class CollabServer {
  readonly rooms = new Map<string, Room>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private offRestore: () => void;

  constructor(
    readonly deps: CollabDeps,
    readonly log: FastifyInstance['log'],
  ) {
    this.offRestore = deps.onRestore((fileId, update) => this.rooms.get(fileId)?.applyRestore(update));
    this.heartbeat = setInterval(() => this.ping(), collabConfig.pingIntervalMs);
    this.heartbeat.unref?.();
  }

  /** Persists a file's unsaved room edits now (no-op when nobody has it open). */
  flushFile(fileId: string): void {
    this.rooms.get(fileId)?.flush();
  }

  /**
   * Applies an update made outside a socket to the open room for `fileId`, so people with the file open see it live.
   * Returns false when nobody has the file open (the caller then saves it straight to storage).
   */
  applyExternal(fileId: string, update: Uint8Array, userId: string): boolean {
    const room = this.rooms.get(fileId);
    if (!room) return false;
    room.applyExternal(update, userId);
    room.flush();
    return true;
  }

  /** Number of sockets connected to a file (tests, diagnostics). */
  connectionCount(fileId: string): number {
    return this.rooms.get(fileId)?.conns.size ?? 0;
  }

  private ping(): void {
    for (const room of this.rooms.values()) {
      for (const c of room.conns.values()) {
        if (!c.alive) {
          c.socket.terminate();
          continue;
        }
        // access can be removed while a connection idles (or only reads): enforce it on every sweep too
        if (!this.refreshRole(c, room.fileId)) continue;
        c.alive = false;
        try {
          c.socket.ping();
        } catch {
          c.socket.terminate();
        }
      }
    }
  }

  handle(socket: WebSocket, req: FastifyRequest<{ Params: { fileId: string } }>): void {
    const fileId = req.params.fileId;
    const user = (req as FastifyRequest & { user: User | null }).user ?? this.deps.authenticate(req.headers.cookie);
    if (!user) {
      socket.close(CLOSE_UNAUTHORIZED, 'Sign in required');
      return;
    }
    const role = this.deps.getFileRole(user.id, fileId);
    if (!role) {
      socket.close(CLOSE_NOT_FOUND, 'File not found');
      return;
    }
    let room = this.rooms.get(fileId);
    if (!room) {
      const state = this.deps.loadState(fileId);
      if (!state) {
        socket.close(CLOSE_NOT_FOUND, 'File not found');
        return;
      }
      room = new Room(fileId, state, this);
      this.rooms.set(fileId, room);
    }
    const conn: Conn = {
      socket,
      user,
      role,
      roleCheckedAt: Date.now(),
      alive: true,
      clientIds: new Set(),
      ackWanted: null,
      viewerWrites: { windowStart: 0, count: 0 },
    };
    room.conns.set(socket, conn);
    const r = room;

    socket.on('pong', () => {
      conn.alive = true;
    });
    socket.on('message', (data: unknown, isBinary: boolean) => {
      conn.alive = true;
      const bytes = toBytes(data);
      if (!bytes || !isBinary) {
        socket.close(CLOSE_BAD_MESSAGE, 'Binary messages only');
        return;
      }
      if (bytes.byteLength > collabConfig.maxMessageBytes) {
        socket.close(CLOSE_TOO_BIG, 'Message too big');
        return;
      }
      try {
        this.onMessage(r, conn, bytes);
      } catch (err) {
        this.log.warn({ err, fileId }, 'collab: bad message');
        socket.close(CLOSE_BAD_MESSAGE, 'Bad message');
      }
    });
    socket.on('close', () => this.onClose(r, conn));
    socket.on('error', () => socket.terminate());

    // greet: role, our state vector (client answers with what we lack), everyone's presence
    send(socket, encodeRole(role));
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_SYNC);
    syncProtocol.writeSyncStep1(e, room.doc);
    send(socket, encoding.toUint8Array(e));
    const states = [...room.awareness.getStates().keys()];
    if (states.length) {
      send(socket, encodeAwarenessMessage(awarenessProtocol.encodeAwarenessUpdate(room.awareness, states)));
    }
  }

  /** Re-checks the role of a writer now and then so a removed share stops writing within seconds. */
  private refreshRole(conn: Conn, fileId: string): boolean {
    if (Date.now() - conn.roleCheckedAt < collabConfig.roleRecheckMs) return true;
    conn.roleCheckedAt = Date.now();
    const role = this.deps.getFileRole(conn.user.id, fileId);
    if (!role) {
      conn.socket.close(CLOSE_FORBIDDEN, 'Access removed');
      return false;
    }
    if (role !== conn.role) {
      conn.role = role;
      send(conn.socket, encodeRole(role));
    }
    return true;
  }

  /**
   * Viewers are read-only except for comments (which live in the doc's `comments` map). The update is applied to a
   * scratch copy of the room doc first and accepted only if it changes nothing but that map, applies completely
   * (no pending structs a later update could complete into an edit), and only touches the viewer's own comments.
   */
  private applyViewerUpdate(room: Room, conn: Conn, update: Uint8Array): void {
    if (update.byteLength <= 2) return; // empty update (e.g. an answer to our state vector with nothing new)
    if (update.byteLength > collabConfig.viewerMaxUpdateBytes) return;
    const w = conn.viewerWrites;
    const now = Date.now();
    if (now - w.windowStart > collabConfig.viewerWindowMs) {
      w.windowStart = now;
      w.count = 0;
    }
    if (++w.count > collabConfig.viewerMaxWrites) return;
    if (!isCommentsOnlyUpdate(room.doc, update, conn.user.id)) return;
    Y.applyUpdate(room.doc, update, conn.socket);
  }

  private onMessage(room: Room, conn: Conn, bytes: Uint8Array): void {
    const decoder = decoding.createDecoder(bytes);
    const type = decoding.readVarUint(decoder);
    switch (type) {
      case MSG_SYNC: {
        const sub = decoding.readVarUint(decoder);
        if (sub === syncProtocol.messageYjsSyncStep1) {
          const e = encoding.createEncoder();
          encoding.writeVarUint(e, MSG_SYNC);
          syncProtocol.writeSyncStep2(e, room.doc, decoding.readVarUint8Array(decoder));
          send(conn.socket, encoding.toUint8Array(e));
        } else if (sub === syncProtocol.messageYjsSyncStep2 || sub === syncProtocol.messageYjsUpdate) {
          if (!this.refreshRole(conn, room.fileId)) return;
          const update = decoding.readVarUint8Array(decoder);
          if (canWrite(conn.role)) Y.applyUpdate(room.doc, update, conn.socket);
          else if (conn.role === 'viewer') this.applyViewerUpdate(room, conn, update);
        } else {
          throw new Error(`unknown sync message ${sub}`);
        }
        return;
      }
      case MSG_AWARENESS: {
        const update = decoding.readVarUint8Array(decoder);
        if (update.byteLength > collabConfig.maxAwarenessBytes) throw new Error('awareness update too big');
        const entries = decodeAwarenessUpdate(update).filter((en) => {
          const owner = room.owners.get(en.clientId);
          return !owner || owner === conn.socket;
        });
        if (!entries.length) return;
        for (const en of entries) {
          if (en.state) en.state = stampIdentity(en.state, conn.user);
          room.owners.set(en.clientId, conn.socket);
          conn.clientIds.add(en.clientId);
        }
        awarenessProtocol.applyAwarenessUpdate(room.awareness, encodeAwarenessUpdate(entries), conn.socket);
        return;
      }
      case MSG_ACK_REQUEST: {
        const seq = decoding.readVarUint(decoder);
        if (room.hasPending) conn.ackWanted = seq;
        else send(conn.socket, encodeAck(seq));
        return;
      }
      default:
        // unknown extension message: ignore (forward compatible)
        return;
    }
  }

  private onClose(room: Room, conn: Conn): void {
    if (!room.conns.delete(conn.socket)) return;
    const ids = [...conn.clientIds].filter((id) => room.owners.get(id) === conn.socket);
    for (const id of ids) room.owners.delete(id);
    if (ids.length) awarenessProtocol.removeAwarenessStates(room.awareness, ids, null);
    if (room.conns.size === 0) {
      room.flush();
      if (room.conns.size === 0 && this.rooms.get(room.fileId) === room) {
        this.rooms.delete(room.fileId);
        room.destroy();
      }
    }
  }

  /** Flushes every room and closes all sockets with 1001 ("going away": reconnect elsewhere). */
  shutdown(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.offRestore();
    for (const room of [...this.rooms.values()]) {
      room.flush();
      for (const c of [...room.conns.values()]) c.socket.close(CLOSE_GOING_AWAY, 'Server restarting');
    }
  }
}

const servers = new WeakMap<CollabDeps, CollabServer>();

/** The sync server registered for these deps (tests use `app.facet.collab`). */
export function collabServerFor(deps: CollabDeps): CollabServer | undefined {
  return servers.get(deps);
}

/**
 * Browsers attach cookies to WebSocket handshakes from any page of the same *site* (e.g. another port on the same
 * host) and do not apply CORS to them, so a handshake from a foreign origin is refused. Requests without an Origin
 * header (non-browser clients) are allowed. Extra origins: FACET_ALLOWED_ORIGINS=https://a.example,https://b.example
 */
export function isOriginAllowed(origin: string | undefined, host: string | undefined, extra = process.env.FACET_ALLOWED_ORIGINS): boolean {
  if (!origin) return true;
  if (extra && extra.split(',').map((s) => s.trim()).filter(Boolean).includes(origin)) return true;
  try {
    return !!host && new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export async function registerCollab(app: FastifyInstance, deps: CollabDeps): Promise<void> {
  const server = new CollabServer(deps, app.log);
  servers.set(deps, server);
  app.addHook('preClose', async () => server.shutdown());
  // A rejected upgrade (401 from a hook, 404 route) is answered through a detached ServerResponse and the socket is
  // half-open afterwards: Node no longer manages it, so without this it leaks until process exit even after the
  // client hangs up (and blocks app.close()). Finish our side when the peer finishes. Harmless for accepted
  // websockets: `ws` does the same after the closing handshake.
  app.server.on('upgrade', (_req, socket) => {
    socket.once('end', () => socket.end());
  });
  // Versions and restores read stored content; clients call this first so they include edits that are still
  // inside the room's save debounce (the backend could call flushFile itself).
  app.post<{ Params: { fileId: string } }>('/api/files/:fileId/sync/flush', async (req, reply) => {
    const user = (req as FastifyRequest & { user: User | null }).user ?? deps.authenticate(req.headers.cookie);
    if (!user) return reply.status(401).send({ error: { code: 'unauthorized', message: 'Sign in required' } });
    if (!deps.getFileRole(user.id, req.params.fileId))
      return reply.status(404).send({ error: { code: 'not_found', message: 'File not found' } });
    server.flushFile(req.params.fileId);
    return { ok: true };
  });
  app.get<{ Params: { fileId: string } }>('/api/files/:fileId/sync', { websocket: true }, (socket, req) => {
    if (!isOriginAllowed(req.headers.origin, req.host)) {
      socket.close(CLOSE_FORBIDDEN, 'Origin not allowed');
      return;
    }
    try {
      server.handle(socket, req);
    } catch (err) {
      app.log.error({ err }, 'collab: connection setup failed');
      socket.close(CLOSE_INTERNAL, 'Internal error');
    }
  });
}
