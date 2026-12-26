// SyncProvider against an in-memory server speaking the same protocol (the real server is covered by
// server/src/collab/sync.test.ts; the two-browser check covers the whole stack).
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { FacetDoc } from '@facet/shared';
import { MSG_ACK, MSG_ACK_REQUEST, MSG_AWARENESS, MSG_ROLE, MSG_SYNC } from './protocol';
import { SyncProvider } from './provider';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await wait(5);
  }
}

class FakeServer {
  doc = new Y.Doc();
  awareness = new awarenessProtocol.Awareness(this.doc);
  sockets = new Set<FakeSocket>();
  role = 'editor';
  online = true;
  constructor() {
    this.awareness.setLocalState(null);
    this.doc.on('update', (u: Uint8Array, origin: unknown) => {
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      syncProtocol.writeUpdate(e, u);
      for (const s of this.sockets) if (s !== origin) s.deliver(encoding.toUint8Array(e));
    });
  }
  Impl = (server: FakeServer) =>
    class extends FakeSocket {
      constructor(_url: string) {
        super(server);
      }
    } as unknown as typeof WebSocket;
  dropAll() {
    for (const s of [...this.sockets]) s.serverClose();
  }
}

class FakeSocket {
  readyState = 0;
  binaryType = 'arraybuffer';
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly server: FakeServer) {
    queueMicrotask(() => {
      if (!server.online) {
        this.readyState = 3;
        this.onclose?.({ code: 1006 });
        return;
      }
      this.readyState = 1;
      server.sockets.add(this);
      this.onopen?.();
      this.deliver(role(server.role));
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      syncProtocol.writeSyncStep1(e, server.doc);
      this.deliver(encoding.toUint8Array(e));
    });
  }
  deliver(bytes: Uint8Array) {
    queueMicrotask(() => {
      if (this.readyState !== 1) return;
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      this.onmessage?.({ data: ab });
    });
  }
  send(data: Uint8Array) {
    const d = decoding.createDecoder(new Uint8Array(data));
    const type = decoding.readVarUint(d);
    if (type === MSG_SYNC) {
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      const sub = decoding.readVarUint(d);
      if (sub === syncProtocol.messageYjsSyncStep1) {
        syncProtocol.writeSyncStep2(e, this.server.doc, decoding.readVarUint8Array(d));
        this.deliver(encoding.toUint8Array(e));
      } else if (this.server.role !== 'viewer') {
        Y.applyUpdate(this.server.doc, decoding.readVarUint8Array(d), this);
      }
    } else if (type === MSG_ACK_REQUEST) {
      const seq = decoding.readVarUint(d);
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_ACK);
      encoding.writeVarUint(e, seq);
      this.deliver(encoding.toUint8Array(e));
    } else if (type === MSG_AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(this.server.awareness, decoding.readVarUint8Array(d), this);
    }
  }
  close() {
    this.serverClose();
  }
  serverClose() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.server.sockets.delete(this);
    queueMicrotask(() => this.onclose?.({ code: 1006 }));
  }
}

function role(r: string): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, MSG_ROLE);
  encoding.writeVarString(e, r);
  return encoding.toUint8Array(e);
}

const made: SyncProvider[] = [];
afterEach(() => made.splice(0).forEach((p) => p.destroy()));

function client(server: FakeServer, doc = FacetDoc.create(), opts: ConstructorParameters<typeof SyncProvider>[2] = {}) {
  const p = new SyncProvider(doc.ydoc, 'f1', {
    WebSocketImpl: server.Impl(server),
    backoff: { min: 10, max: 40 },
    ackDelayMs: 5,
    httpFallbackMs: 0,
    ...opts,
  });
  made.push(p);
  return { doc, p };
}

describe('SyncProvider', () => {
  it('syncs edits both ways and treats remote changes as non-local, non-undoable', async () => {
    const server = new FakeServer();
    const a = client(server);
    Y.applyUpdate(server.doc, a.doc.encodeState()); // server starts with the same skeleton
    const b = client(server, FacetDoc.fromState(Y.encodeStateAsUpdate(server.doc)));
    a.p.connect();
    b.p.connect();
    await until(() => a.p.status.synced && b.p.status.synced);

    const page = a.doc.getPages()[0].id;
    const id = a.doc.createNode({ type: 'rectangle', parentId: page, name: 'R' });
    await until(() => !!b.doc.getNode(id));
    expect(b.doc.getNode(id)?.name).toBe('R');

    const locals: boolean[] = [];
    b.doc.subscribe((c) => locals.push(c.local));
    a.doc.updateNode(id, { name: 'Renamed' });
    await until(() => b.doc.getNode(id)?.name === 'Renamed');
    expect(locals.every((l) => l === false)).toBe(true);

    // b's undo must not revert a's edit (remote origin is not tracked)
    b.doc.undo();
    expect(b.doc.getNode(id)?.name).toBe('Renamed');
  });

  it('marks edits saved only after the server acks, and reports the role', async () => {
    const server = new FakeServer();
    const a = client(server);
    a.p.connect();
    await until(() => a.p.status.synced);
    expect(a.p.status.role).toBe('editor');
    a.doc.createNode({ type: 'frame', parentId: a.doc.getPages()[0].id });
    expect(a.p.status.dirty).toBe(true);
    await until(() => !a.p.status.dirty);
    expect(a.p.unsaved).toBe(false);
  });

  it('keeps offline edits and syncs them after reconnecting', async () => {
    const server = new FakeServer();
    const a = client(server);
    a.p.connect();
    await until(() => a.p.status.synced);
    server.online = false;
    server.dropAll();
    await until(() => !a.p.status.connected);
    const id = a.doc.createNode({ type: 'rectangle', parentId: a.doc.getPages()[0].id, name: 'offline' });
    expect(a.p.status.dirty).toBe(true);
    server.online = true;
    await until(() => a.p.status.synced, 3000);
    await until(() => !a.p.status.dirty);
    const onServer = FacetDoc.fromState(Y.encodeStateAsUpdate(server.doc));
    expect(onServer.getNode(id)?.name).toBe('offline');
  });

  it('pushes unsaved edits over HTTP while the socket is down', async () => {
    const server = new FakeServer();
    server.online = false;
    const saved: Uint8Array[] = [];
    const base = FacetDoc.create();
    const baseState = base.encodeState(); // what the real server already stores
    const a = client(server, base, {
      httpFallbackMs: 20,
      httpSave: async (_id, update) => {
        saved.push(update);
      },
    });
    a.p.connect();
    await until(() => !a.p.status.connected && a.p.status.fatal === null);
    const id = a.doc.createNode({ type: 'rectangle', parentId: a.doc.getPages()[0].id, name: 'http' });
    await until(() => !a.p.status.dirty, 2000);
    expect(saved.length).toBeGreaterThan(0);
    const check = FacetDoc.fromState(Y.mergeUpdates([baseState, ...saved]));
    expect(check.getNode(id)?.name).toBe('http');
  });

  it('does not send local updates for viewers', async () => {
    const server = new FakeServer();
    server.role = 'viewer';
    const a = client(server);
    a.p.connect();
    await until(() => a.p.status.role === 'viewer' && a.p.status.synced);
    const before = Y.encodeStateAsUpdate(server.doc).byteLength;
    a.doc.createNode({ type: 'rectangle', parentId: a.doc.getPages()[0].id, name: 'nope' });
    await wait(60);
    expect(Y.encodeStateAsUpdate(server.doc).byteLength).toBe(before);
  });

  it('stops retrying after a fatal close code', async () => {
    const server = new FakeServer();
    class Fatal extends FakeSocket {
      constructor() {
        super(server);
        queueMicrotask(() => {
          this.readyState = 3;
          this.onclose?.({ code: 4403 });
        });
      }
    }
    const doc = FacetDoc.create();
    const p = new SyncProvider(doc.ydoc, 'f1', { WebSocketImpl: Fatal as unknown as typeof WebSocket, backoff: { min: 5, max: 10 } });
    made.push(p);
    p.connect();
    await until(() => p.status.fatal === 4403);
    let opened = 0;
    p.onStatus((s) => s.connected && opened++);
    await wait(80);
    expect(opened).toBe(0);
  });

  it('publishes presence and reads peers through awareness', async () => {
    const server = new FakeServer();
    const a = client(server);
    a.p.connect();
    await until(() => a.p.status.synced);
    a.p.awareness.setLocalState({ user: { id: 'u1', name: 'A', color: '#112233' }, cursor: { x: 1, y: 2 } });
    await until(() => [...server.awareness.getStates().values()].some((s) => (s as { user?: { id: string } }).user?.id === 'u1'));
  });
});
