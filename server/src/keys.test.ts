// Connection keys (used by the Claude MCP server) and the live-update route that shows its edits in open boards.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { FacetDoc } from '@facet/shared';
import { MSG_SYNC } from './collab/protocol';
import { signup, startTestServer, type TestServer } from './test-utils';

let ts: TestServer;
beforeAll(async () => {
  ts = await startTestServer();
});
afterAll(async () => {
  await ts.close();
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function withKey(secret: string, method: string, url: string, body?: Uint8Array | object, type = 'application/json') {
  const isBytes = body instanceof Uint8Array;
  return ts.app.inject({
    method: method as 'GET',
    url,
    headers: { authorization: `Bearer ${secret}`, ...(body ? { 'content-type': type } : {}) },
    payload: body === undefined ? undefined : isBytes ? Buffer.from(body) : JSON.stringify(body),
  });
}

async function makeKey(user: Awaited<ReturnType<typeof signup>>, name = 'Claude') {
  return user.json<{ key: { id: string; name: string; prefix: string }; secret: string }>(user.post('/api/keys', { name }));
}

describe('connection keys', () => {
  it('creates a key once, never lists the secret, and the key signs in as its owner', async () => {
    const u = await signup(ts.app, 'Keyer');
    const { key, secret } = await makeKey(u);
    expect(secret).toMatch(/^fk_[A-Za-z0-9_-]{40,}$/);
    expect(key.prefix).toBe(secret.slice(0, 7));

    const list = await u.get('/api/keys');
    expect(list.body).not.toContain(secret);
    expect(list.json().keys).toHaveLength(1);

    const me = await withKey(secret, 'GET', '/api/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json().user.id).toBe(u.user.id);
  });

  it('stores only a hash of the key', async () => {
    const u = await signup(ts.app, 'Hasher');
    const { secret } = await makeKey(u);
    const rows = ts.app.facet.db.all<{ key_hash: string }>('SELECT key_hash FROM api_keys');
    expect(rows.every((r) => !r.key_hash.includes(secret))).toBe(true);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.key_hash))).toBe(true);
  });

  it('rejects missing, malformed, wrong and revoked keys', async () => {
    const u = await signup(ts.app, 'Revoker');
    const { key, secret } = await makeKey(u);
    expect((await ts.app.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await withKey('nope', 'GET', '/api/auth/me')).statusCode).toBe(401);
    expect((await withKey('fk_' + 'a'.repeat(43), 'GET', '/api/auth/me')).statusCode).toBe(401);
    expect((await withKey(secret, 'GET', '/api/auth/me')).statusCode).toBe(200);

    expect((await u.del(`/api/keys/${key.id}`)).statusCode).toBe(204);
    expect((await withKey(secret, 'GET', '/api/auth/me')).statusCode).toBe(401);
    expect((await u.del(`/api/keys/${key.id}`)).statusCode).toBe(404);
  });

  it('a key cannot create, list or revoke keys', async () => {
    const u = await signup(ts.app, 'NoMint');
    const { key, secret } = await makeKey(u);
    expect((await withKey(secret, 'POST', '/api/keys', { name: 'x' })).statusCode).toBe(403);
    expect((await withKey(secret, 'GET', '/api/keys')).statusCode).toBe(403);
    expect((await withKey(secret, 'DELETE', `/api/keys/${key.id}`)).statusCode).toBe(403);
  });

  it("one user cannot revoke or use another user's key", async () => {
    const a = await signup(ts.app, 'Alice');
    const b = await signup(ts.app, 'Bob');
    const { key, secret } = await makeKey(a);
    expect((await b.del(`/api/keys/${key.id}`)).statusCode).toBe(404);
    expect((await b.get('/api/keys')).json().keys).toHaveLength(0);
    const me = await withKey(secret, 'GET', '/api/auth/me');
    expect(me.json().user.id).toBe(a.user.id);
  });

  it('keys follow file permissions: a key cannot reach a file its owner cannot', async () => {
    const a = await signup(ts.app, 'Owner');
    const b = await signup(ts.app, 'Stranger');
    const file = await a.createFile((await a.drafts()).id, 'Private');
    const { secret } = await makeKey(b);
    expect((await withKey(secret, 'GET', `/api/files/${file.id}/content`)).statusCode).toBeGreaterThanOrEqual(403);
  });

  it('caps the number of keys per user and validates the name', async () => {
    const u = await signup(ts.app, 'Capper');
    expect((await u.post('/api/keys', { name: '  ' })).statusCode).toBe(400);
    for (let i = 0; i < 10; i++) await makeKey(u, `k${i}`);
    const over = await u.post('/api/keys', { name: 'eleventh' });
    expect(over.statusCode).toBe(400);
    expect(over.json().error.code).toBe('too_many_keys');
  });
});

describe('live content update', () => {
  async function setup() {
    const u = await signup(ts.app, 'Live');
    const file = await u.createFile((await u.drafts()).id, 'Board');
    const { secret } = await makeKey(u);
    return { u, file, secret };
  }

  async function stateOf(u: Awaited<ReturnType<typeof signup>>, fileId: string) {
    return FacetDoc.fromState(new Uint8Array((await u.get(`/api/files/${fileId}/content`)).rawPayload));
  }

  function editDelta(doc: FacetDoc, text: string): Uint8Array {
    const sv = Y.encodeStateVector(doc.ydoc);
    const page = doc.getPages()[0];
    doc.createNode({ type: 'sticky', parentId: page.id, characters: text, name: 'Sticky' });
    return Y.encodeStateAsUpdate(doc.ydoc, sv);
  }

  it('with nobody connected it saves straight to storage', async () => {
    const { u, file, secret } = await setup();
    const doc = await stateOf(u, file.id);
    const res = await withKey(secret, 'PUT', `/api/files/${file.id}/content/live`, editDelta(doc, 'hello'), 'application/octet-stream');
    expect(res.statusCode).toBe(200);
    const after = await stateOf(u, file.id);
    expect([...after.allNodes()].some((n) => n.type === 'sticky' && n.characters === 'hello')).toBe(true);
  });

  it('rejects garbage bytes and viewers', async () => {
    const { file, secret } = await setup();
    const bad = await withKey(secret, 'PUT', `/api/files/${file.id}/content/live`, new Uint8Array([1, 2, 3, 4]), 'application/octet-stream');
    expect(bad.statusCode).toBe(400);

    const other = await signup(ts.app, 'Viewer');
    await ts.app.inject({ method: 'GET', url: '/api/health' });
    const { secret: otherSecret } = await makeKey(other);
    const res = await withKey(otherSecret, 'PUT', `/api/files/${file.id}/content/live`, new Uint8Array([1]), 'application/octet-stream');
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('with the board open in another window, the edit appears there live and is also saved', async () => {
    await ts.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = ts.app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('no address');
    const { u, file, secret } = await setup();

    // a minimal stand-in for an open Facet window
    const window = new Y.Doc();
    const socket = new WebSocket(`ws://127.0.0.1:${addr.port}/api/files/${file.id}/sync`, { headers: { cookie: u.cookie! } });
    socket.binaryType = 'nodebuffer';
    let synced = false;
    socket.on('message', (data: Buffer) => {
      const d = decoding.createDecoder(new Uint8Array(data));
      if (decoding.readVarUint(d) !== MSG_SYNC) return;
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      const sub = syncProtocol.readSyncMessage(d, e, window, 'server');
      if (encoding.length(e) > 1) socket.send(encoding.toUint8Array(e));
      if (sub === syncProtocol.messageYjsSyncStep2) synced = true;
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => {
        const e = encoding.createEncoder();
        encoding.writeVarUint(e, MSG_SYNC);
        syncProtocol.writeSyncStep1(e, window);
        socket.send(encoding.toUint8Array(e));
        resolve();
      });
      socket.once('error', reject);
    });
    for (let i = 0; i < 100 && !synced; i++) await wait(20);
    expect(synced).toBe(true);

    const doc = await stateOf(u, file.id);
    const res = await withKey(secret, 'PUT', `/api/files/${file.id}/content/live`, editDelta(doc, 'live!'), 'application/octet-stream');
    expect(res.statusCode).toBe(200);

    let seen = false;
    for (let i = 0; i < 100 && !seen; i++) {
      seen = [...window.getMap<Y.Map<unknown>>('nodes').values()].some((m) => m.get('characters') === 'live!');
      if (!seen) await wait(20);
    }
    expect(seen).toBe(true);

    // and it is stored (the room flushes right away)
    const stored = await stateOf(u, file.id);
    expect([...stored.allNodes()].some((n) => n.characters === 'live!')).toBe(true);

    socket.close();
    await wait(50);
  });
});
