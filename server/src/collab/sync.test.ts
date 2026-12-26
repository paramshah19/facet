// Real-WebSocket tests for the sync server: `ws` clients against app.listen on port 0.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { FacetDoc } from '@facet/shared';
import { signup, startTestServer, type TestServer } from '../test-utils';
import { collabConfig, collabServerFor } from './index';
import {
  MSG_ACK,
  MSG_ACK_REQUEST,
  MSG_AWARENESS,
  MSG_ROLE,
  MSG_SYNC,
  decodeAwarenessUpdate,
  encodeAwarenessMessage,
  encodeAwarenessUpdate,
} from './protocol';

let ts: TestServer;
let base: string;

beforeAll(async () => {
  collabConfig.saveDebounceMs = 50;
  collabConfig.saveMaxWaitMs = 200;
  collabConfig.roleRecheckMs = 0;
  ts = await startTestServer();
  await ts.app.listen({ port: 0, host: '127.0.0.1' });
  const addr = ts.app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  base = `ws://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await ts.close();
});

const peers: Peer[] = [];
afterEach(async () => {
  await Promise.all(peers.splice(0).map((p) => p.close()));
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, ms = 3000, label = 'condition'): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await wait(10);
  }
}

/** Minimal sync client: a Y.Doc wired to the socket with the same protocol as the web provider. */
class Peer {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  socket: WebSocket;
  role: string | null = null;
  synced = false;
  acks: number[] = [];
  closeCode: number | null = null;
  opened: Promise<void>;
  closed: Promise<number>;

  constructor(url: string, cookie: string | null) {
    this.socket = new WebSocket(url, { headers: cookie ? { cookie } : {} });
    this.socket.binaryType = 'nodebuffer';
    this.opened = new Promise((resolve, reject) => {
      this.socket.once('open', () => resolve());
      this.socket.once('unexpected-response', (req, res) => {
        reject(new Error(`http ${res.statusCode}`));
        res.resume();
        req.destroy(); // drop the keep-alive connection so server.close() is not held open
      });
      this.socket.once('error', reject);
    });
    this.opened.catch(() => {});
    this.closed = new Promise((resolve) =>
      this.socket.once('close', (code) => {
        this.closeCode = code;
        resolve(code);
      }),
    );
    this.socket.on('message', (data: Buffer) => this.onMessage(new Uint8Array(data)));
    this.socket.once('open', () => {
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      syncProtocol.writeSyncStep1(e, this.doc);
      this.send(encoding.toUint8Array(e));
    });
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === this) return;
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      syncProtocol.writeUpdate(e, update);
      this.send(encoding.toUint8Array(e));
    });
    this.awareness.on('update', ({ added, updated, removed }: Record<string, number[]>, origin: unknown) => {
      if (origin === this) return;
      const changed = [...added, ...updated, ...removed];
      this.send(encodeAwarenessMessage(awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed)));
    });
  }

  send(msg: Uint8Array) {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(msg);
  }

  private onMessage(bytes: Uint8Array) {
    const d = decoding.createDecoder(bytes);
    const type = decoding.readVarUint(d);
    if (type === MSG_SYNC) {
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      const sub = syncProtocol.readSyncMessage(d, e, this.doc, this);
      if (encoding.length(e) > 1) this.send(encoding.toUint8Array(e));
      if (sub === syncProtocol.messageYjsSyncStep2) this.synced = true;
    } else if (type === MSG_AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(d), this);
    } else if (type === MSG_ACK) {
      this.acks.push(decoding.readVarUint(d));
    } else if (type === MSG_ROLE) {
      this.role = decoding.readVarString(d);
    }
  }

  requestAck(seq: number) {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_ACK_REQUEST);
    encoding.writeVarUint(e, seq);
    this.send(encoding.toUint8Array(e));
  }

  async close() {
    this.awareness.destroy();
    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) {
      this.socket.close();
      await this.closed;
    }
  }
}

function connect(fileId: string, cookie: string | null): Peer {
  const p = new Peer(`${base}/api/files/${fileId}/sync`, cookie);
  peers.push(p);
  return p;
}

async function setup() {
  const owner = await signup(ts.app, 'Owner');
  const drafts = await owner.drafts();
  const file = await owner.createFile(drafts.id, 'Sync test');
  return { owner, file };
}

const nodes = (p: Peer) => p.doc.getMap('nodes');

describe('collab sync server', () => {
  it('two clients converge in both directions', async () => {
    const { owner, file } = await setup();
    const a = connect(file.id, owner.cookie);
    const b = connect(file.id, owner.cookie);
    await Promise.all([a.opened, b.opened]);
    await until(() => a.synced && b.synced, 3000, 'initial sync');
    // the server sent the stored document (root + one page)
    expect(nodes(a).size).toBe(2);
    expect(a.role).toBe('owner');

    const m = new Y.Map<unknown>();
    m.set('name', 'from A');
    nodes(a).set('nodeA', m);
    await until(() => nodes(b).has('nodeA'), 3000, 'A → B');

    const m2 = new Y.Map<unknown>();
    m2.set('name', 'from B');
    nodes(b).set('nodeB', m2);
    await until(() => nodes(a).has('nodeB'), 3000, 'B → A');
    expect(a.doc.getMap('nodes').toJSON()).toEqual(b.doc.getMap('nodes').toJSON());
  });

  it('concurrent offline edits merge on reconnect', async () => {
    const { owner, file } = await setup();
    const a = connect(file.id, owner.cookie);
    await a.opened;
    await until(() => a.synced);
    // B edits while offline: a doc that already has the stored state, edited before connecting
    const b = new Peer(`${base}/api/files/${file.id}/sync`, owner.cookie);
    peers.push(b);
    Y.applyUpdate(b.doc, ts.app.facet.collab.loadState(file.id)!, b);
    nodes(b).set('offline', new Y.Map());
    nodes(a).set('online', new Y.Map());
    await b.opened;
    await until(() => nodes(a).has('offline') && nodes(b).has('online'), 3000, 'merge');
  });

  it('viewer cannot write but can publish presence', async () => {
    const { owner, file } = await setup();
    const viewer = await signup(ts.app, 'Viewer');
    expect((await owner.post(`/api/files/${file.id}/shares`, { email: viewerEmail(viewer), role: 'viewer' })).statusCode).toBe(200);
    const o = connect(file.id, owner.cookie);
    const v = connect(file.id, viewer.cookie);
    await Promise.all([o.opened, v.opened]);
    await until(() => o.synced && v.synced && v.role === 'viewer');
    nodes(v).set('evil', new Y.Map());
    v.awareness.setLocalState({ user: { id: 'spoofed', name: 'Mallory', color: '#00ff00' }, cursor: { x: 1, y: 2 } });
    await until(() => o.awareness.getStates().has(v.doc.clientID), 3000, 'viewer presence');
    // the server stamps the real identity
    const st = o.awareness.getStates().get(v.doc.clientID) as { user: { id: string; name: string; color: string } };
    expect(st.user).toEqual({ id: viewer.user.id, name: 'Viewer', color: '#00ff00' });
    await wait(300);
    expect(nodes(o).has('evil')).toBe(false);
    const stored = FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!);
    expect(stored.nodes.has('evil')).toBe(false);
  });

  describe('viewer comments', () => {
    const comment = (id: string, authorId: string, body = 'hi') => ({
      id, parentId: null, pageId: 'p', nodeId: null, x: 1, y: 2, authorId, authorName: 'V', body,
      createdAt: 1, editedAt: null, resolved: false,
    });

    async function viewerSetup() {
      const { owner, file } = await setup();
      const viewer = await signup(ts.app, 'Viewer');
      await owner.post(`/api/files/${file.id}/shares`, { email: viewerEmail(viewer), role: 'viewer' });
      const o = connect(file.id, owner.cookie);
      const v = connect(file.id, viewer.cookie);
      await Promise.all([o.opened, v.opened]);
      await until(() => o.synced && v.synced && v.role === 'viewer');
      return { owner, viewer, file, o, v };
    }

    it('a viewer can add, edit and delete their own comments, others see them, and they persist', async () => {
      const { viewer, file, o, v } = await viewerSetup();
      v.doc.getMap('comments').set('c1', comment('c1', viewer.user.id));
      await until(() => o.doc.getMap('comments').has('c1'), 3000, 'comment reaches owner');
      v.doc.getMap('comments').set('c1', { ...comment('c1', viewer.user.id, 'edited'), editedAt: 2 });
      await until(() => (o.doc.getMap('comments').get('c1') as { body: string }).body === 'edited', 3000, 'edit');
      await wait(700);
      const stored = FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!);
      expect(stored.comments.has('c1')).toBe(true);
      v.doc.getMap('comments').delete('c1');
      await until(() => !o.doc.getMap('comments').has('c1'), 3000, 'delete');
    });

    it('rejects an update that mixes a comment with a node edit', async () => {
      const { viewer, file, o, v } = await viewerSetup();
      v.doc.transact(() => {
        v.doc.getMap('comments').set('c2', comment('c2', viewer.user.id));
        v.doc.getMap('nodes').set('evil', new Y.Map());
      });
      await wait(400);
      expect(o.doc.getMap('comments').has('c2')).toBe(false);
      expect(o.doc.getMap('nodes').has('evil')).toBe(false);
      expect(FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!).nodes.has('evil')).toBe(false);
    });

    it('rejects comments attributed to someone else and edits of other users comments', async () => {
      const { owner, viewer, o, v } = await viewerSetup();
      v.doc.getMap('comments').set('spoof', comment('spoof', owner.user.id));
      o.doc.getMap('comments').set('theirs', comment('theirs', owner.user.id, 'owner says'));
      await until(() => v.doc.getMap('comments').has('theirs'), 3000, 'owner comment reaches viewer');
      v.doc.getMap('comments').set('theirs', comment('theirs', viewer.user.id, 'hijacked'));
      v.doc.getMap('comments').delete('theirs');
      await wait(400);
      expect(o.doc.getMap('comments').has('spoof')).toBe(false);
      expect((o.doc.getMap('comments').get('theirs') as { body: string }).body).toBe('owner says');
    });

    it('rejects an update with a missing dependency (could later complete into an edit)', async () => {
      const { viewer, file, o, v } = await viewerSetup();
      // an update whose struct depends on a clock the server has never seen
      const ghost = new Y.Doc();
      ghost.clientID = 4242;
      ghost.getMap('nodes').set('a', new Y.Map()); // clock 0 (never sent)
      const first = Y.encodeStateAsUpdate(ghost);
      const sv = Y.encodeStateVector(ghost);
      ghost.getMap('nodes').set('b', new Y.Map()); // clock 1 (depends on clock 0)
      const dependent = Y.encodeStateAsUpdate(ghost, sv);
      const send = (u: Uint8Array) => {
        const e = encoding.createEncoder();
        encoding.writeVarUint(e, MSG_SYNC);
        syncProtocol.writeUpdate(e, u);
        v.send(encoding.toUint8Array(e));
      };
      send(dependent);
      await wait(200);
      send(first);
      await wait(400);
      expect(o.doc.getMap('nodes').has('a')).toBe(false);
      expect(o.doc.getMap('nodes').has('b')).toBe(false);
      expect(FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!).nodes.has('b')).toBe(false);
      expect(viewer.user.id).toBeTruthy();
    });
  });

  it('refuses a WebSocket handshake from a foreign Origin (cross-site WebSocket hijacking) but allows the same origin', async () => {
    const { owner, file } = await setup();
    const url = `${base}/api/files/${file.id}/sync`;
    const host = new URL(base).host;
    const open = (origin?: string) => {
      const sock = new WebSocket(url, { headers: { cookie: owner.cookie!, ...(origin ? { origin } : {}) } });
      return new Promise<number>((resolve) => {
        sock.once('close', (code) => resolve(code));
        sock.once('error', () => resolve(-1));
        sock.once('open', () => setTimeout(() => sock.close(), 300));
      });
    };
    expect(await open('https://evil.example')).toBe(4403);
    expect(await open(`http://localhost:5173`)).toBe(4403);
    expect(await open(`http://${host}`)).not.toBe(4403);
    expect(await open()).not.toBe(4403);
  });

  it('rejects unauthenticated upgrades and users without access', async () => {
    const { file } = await setup();
    const anon = new Peer(`${base}/api/files/${file.id}/sync`, null);
    await expect(anon.opened).rejects.toThrow('http 401');
    const stranger = await signup(ts.app, 'Stranger');
    const s = connect(file.id, stranger.cookie);
    expect(await s.closed).toBe(4404);
    const missing = connect('does-not-exist', stranger.cookie);
    expect(await missing.closed).toBe(4404);
  });

  it('persists within the debounce window, acks, and unloads after the last disconnect', async () => {
    const { owner, file } = await setup();
    const a = connect(file.id, owner.cookie);
    await a.opened;
    await until(() => a.synced);
    const m = new Y.Map<unknown>();
    m.set('name', 'persist me');
    nodes(a).set('p1', m);
    a.requestAck(7);
    await until(() => a.acks.includes(7), 3000, 'ack');
    // ack means stored
    expect(FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!).nodes.has('p1')).toBe(true);
    // an ack request with nothing pending is answered at once
    a.requestAck(8);
    await until(() => a.acks.includes(8));

    nodes(a).set('p2', new Y.Map());
    await a.close();
    const server = collabServerFor(ts.app.facet.collab)!;
    await until(() => !server.rooms.has(file.id), 3000, 'room unload');
    expect(FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!).nodes.has('p2')).toBe(true);
    // the HTTP content route sees it too
    const res = await owner.get(`/api/files/${file.id}/content`);
    const doc = FacetDoc.fromState(new Uint8Array(res.rawPayload));
    expect(doc.nodes.has('p2')).toBe(true);
  });

  it('broadcasts version restores to connected clients', async () => {
    const { owner, file } = await setup();
    const a = connect(file.id, owner.cookie);
    const b = connect(file.id, owner.cookie);
    await Promise.all([a.opened, b.opened]);
    await until(() => a.synced && b.synced);
    const { version } = (await owner.post(`/api/files/${file.id}/versions`, { label: 'clean' })).json() as {
      version: { id: string };
    };
    nodes(a).set('later', new Y.Map());
    await until(() => nodes(b).has('later'));
    a.requestAck(1);
    await until(() => a.acks.includes(1));
    // an edit that is still in the server's debounce window when the restore happens
    collabConfig.saveDebounceMs = 5000;
    collabConfig.saveMaxWaitMs = 5000;
    try {
      nodes(b).set('unsaved', new Y.Map());
      await until(() => nodes(a).has('unsaved'));
      const r = await owner.post(`/api/files/${file.id}/versions/${version.id}/restore`);
      expect(r.statusCode).toBe(200);
      await until(() => !nodes(a).has('later') && !nodes(b).has('later') && !nodes(a).has('unsaved') && !nodes(b).has('unsaved'), 3000, 'restore');
    } finally {
      collabConfig.saveDebounceMs = 50;
      collabConfig.saveMaxWaitMs = 200;
    }
    expect(nodes(a).toJSON()).toEqual(nodes(b).toJSON());
    expect(nodes(a).size).toBe(2);
    await a.close();
    await b.close();
    const server = collabServerFor(ts.app.facet.collab)!;
    await until(() => !server.rooms.has(file.id));
    const stored = FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!);
    expect(stored.nodes.size).toBe(2);
  });

  it('removes presence of disconnected clients and protects other clients’ entries', async () => {
    const { owner, file } = await setup();
    const a = connect(file.id, owner.cookie);
    const b = connect(file.id, owner.cookie);
    await Promise.all([a.opened, b.opened]);
    a.awareness.setLocalState({ user: { id: 'x', name: 'x', color: '#123456' }, cursor: null });
    await until(() => b.awareness.getStates().has(a.doc.clientID));
    // B tries to remove A's presence by sending a forged entry for A's client id
    b.send(
      encodeAwarenessMessage(encodeAwarenessUpdate([{ clientId: a.doc.clientID, clock: 999, state: null }])),
    );
    await wait(200);
    const c = connect(file.id, owner.cookie);
    await c.opened;
    await until(() => c.awareness.getStates().has(a.doc.clientID), 3000, 'A presence still on server');
    await a.close();
    await until(() => !b.awareness.getStates().has(a.doc.clientID), 3000, 'A presence removed');
    expect(decodeAwarenessUpdate(encodeAwarenessUpdate([{ clientId: 1, clock: 2, state: { a: 1 } }]))).toEqual([
      { clientId: 1, clock: 2, state: { a: 1 } },
    ]);
  });

  it('closes sockets that send oversized messages', async () => {
    const { owner, file } = await setup();
    const prev = collabConfig.maxMessageBytes;
    collabConfig.maxMessageBytes = 1024;
    try {
      const a = connect(file.id, owner.cookie);
      await a.opened;
      a.send(new Uint8Array(4096));
      expect(await a.closed).toBe(1009);
    } finally {
      collabConfig.maxMessageBytes = prev;
    }
  });

  it('stops accepting writes after access is removed', async () => {
    const { owner, file } = await setup();
    const ed = await signup(ts.app, 'Editor');
    await owner.post(`/api/files/${file.id}/shares`, { email: viewerEmail(ed), role: 'editor' });
    const e = connect(file.id, ed.cookie);
    await e.opened;
    await until(() => e.synced && e.role === 'editor');
    expect((await owner.del(`/api/files/${file.id}/shares/${ed.user.id}`)).statusCode).toBe(204);
    nodes(e).set('after-removal', new Y.Map());
    expect(await e.closed).toBe(4403);
    expect(FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!).nodes.has('after-removal')).toBe(false);
  });

  it('closes idle connections whose access was removed on the next heartbeat sweep', async () => {
    const { owner, file } = await setup();
    const ed = await signup(ts.app, 'Idle');
    await owner.post(`/api/files/${file.id}/shares`, { email: viewerEmail(ed), role: 'viewer' });
    const v = connect(file.id, ed.cookie);
    await v.opened;
    await until(() => v.synced && v.role === 'viewer');
    expect((await owner.del(`/api/files/${file.id}/shares/${ed.user.id}`)).statusCode).toBe(204);
    (collabServerFor(ts.app.facet.collab)! as unknown as { ping(): void }).ping();
    expect(await v.closed).toBe(4403);
  });

  it('flush endpoint persists pending room edits so versions include them', async () => {
    const { owner, file } = await setup();
    const prev = collabConfig.saveDebounceMs;
    const prevMax = collabConfig.saveMaxWaitMs;
    collabConfig.saveDebounceMs = 60_000;
    collabConfig.saveMaxWaitMs = 60_000;
    try {
      const a = connect(file.id, owner.cookie);
      await a.opened;
      await until(() => a.synced);
      nodes(a).set('late', new Y.Map());
      await until(() => FacetDoc.fromState(Y.encodeStateAsUpdate(collabServerFor(ts.app.facet.collab)!.rooms.get(file.id)!.doc)).nodes.has('late'));
      expect(FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!).nodes.has('late')).toBe(false);
      expect((await owner.post(`/api/files/${file.id}/sync/flush`, {})).statusCode).toBe(200);
      expect(FacetDoc.fromState(ts.app.facet.collab.loadState(file.id)!).nodes.has('late')).toBe(true);
      const stranger = await signup(ts.app, 'Nosy');
      expect((await stranger.post(`/api/files/${file.id}/sync/flush`, {})).statusCode).toBe(404);
    } finally {
      collabConfig.saveDebounceMs = prev;
      collabConfig.saveMaxWaitMs = prevMax;
    }
  });

  it('terminates sockets that stop answering pings', async () => {
    const { owner, file } = await setup();
    const server = collabServerFor(ts.app.facet.collab)!;
    const a = connect(file.id, owner.cookie);
    await a.opened;
    await until(() => server.connectionCount(file.id) === 1 && a.synced, 3000, 'synced');
    await wait(100); // let the greeting exchange settle so nothing else counts as a sign of life
    // simulate a dead peer: ws clients auto-pong, so stop the socket from reading
    const raw = (a.socket as unknown as { _socket: { pause(): void; resume(): void } })._socket;
    raw.pause();
    try {
      const ping = (server as unknown as { ping(): void }).ping.bind(server);
      ping(); // marks not-alive and pings
      await wait(50);
      ping(); // no pong arrived -> terminate
      await until(() => server.connectionCount(file.id) === 0, 3000, 'terminated');
    } finally {
      raw.resume();
    }
  });
});

function viewerEmail(c: { user: { email: string } }): string {
  return c.user.email;
}
