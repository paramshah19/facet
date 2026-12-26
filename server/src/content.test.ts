import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { FacetDoc, type FileMeta, type Version } from '@facet/shared';
import { AUTO_VERSION_LABEL, BEFORE_RESTORE_LABEL, computeRestoreUpdate } from './content';
import { pngBytes, signup, startTestServer, type Client, type TestServer } from './test-utils';

let s: TestServer;
let t = 1_700_000_000_000;
const MIN = 60_000;
beforeEach(async () => {
  s = await startTestServer({ now: () => t });
});
afterEach(async () => {
  await s.close();
});

async function load(c: Client, fileId: string): Promise<FacetDoc> {
  const res = await c.get(`/api/files/${fileId}/content`);
  expect(res.statusCode).toBe(200);
  return FacetDoc.fromState(new Uint8Array(res.rawPayload));
}

/** Applies `edit` to `doc` and returns only the delta it produced. */
function delta(doc: FacetDoc, edit: (d: FacetDoc) => void): Uint8Array {
  const sv = Y.encodeStateVector(doc.ydoc);
  edit(doc);
  return Y.encodeStateAsUpdate(doc.ydoc, sv);
}

async function setup() {
  const a = await signup(s.app, 'A');
  const file = await a.createFile((await a.drafts()).id, 'Doc');
  return { a, file };
}

describe('content', () => {
  it('PUT merges concurrent updates: both survive, nothing is overwritten', async () => {
    const { a, file } = await setup();
    const alice = await load(a, file.id);
    const bob = await load(a, file.id);
    const page = alice.getPages()[0].id;
    const u1 = delta(alice, (d) => d.createNode({ type: 'rectangle', parentId: page, name: 'Alice box' }));
    const u2 = delta(bob, (d) => d.createNode({ type: 'ellipse', parentId: page, name: 'Bob circle' }));

    const r1 = await a.put(`/api/files/${file.id}/content`, u1);
    expect(r1.statusCode).toBe(200);
    expect(r1.json()).toEqual({ ok: true, updatedAt: t });
    expect((await a.put(`/api/files/${file.id}/content`, u2)).statusCode).toBe(200);
    // re-sending is idempotent
    expect((await a.put(`/api/files/${file.id}/content`, u1)).statusCode).toBe(200);

    const merged = await load(a, file.id);
    const names = [...merged.allNodes()].map((n) => n.name);
    expect(names).toContain('Alice box');
    expect(names).toContain('Bob circle');
    expect(merged.getChildren(page)).toHaveLength(2);
  });

  it('PUT with a full state from a stale client does not drop newer edits', async () => {
    const { a, file } = await setup();
    const stale = await load(a, file.id);
    const fresh = await load(a, file.id);
    const page = fresh.getPages()[0].id;
    await a.put(`/api/files/${file.id}/content`, delta(fresh, (d) => d.createNode({ type: 'text', parentId: page, name: 'New' })));
    await a.put(`/api/files/${file.id}/content`, stale.encodeState());
    expect([...(await load(a, file.id)).allNodes()].some((n) => n.name === 'New')).toBe(true);
  });

  it('bumps the file updatedAt', async () => {
    const { a, file } = await setup();
    t += 5000;
    const doc = await load(a, file.id);
    await a.put(`/api/files/${file.id}/content`, delta(doc, (d) => d.updateNode(d.getPages()[0].id, { name: 'P' })));
    expect((await a.json<{ file: FileMeta }>(a.get(`/api/files/${file.id}`))).file.updatedAt).toBe(t);
  });

  it('rejects invalid Yjs updates, empty bodies and wrong content types', async () => {
    const { a, file } = await setup();
    const garbage = await a.put(`/api/files/${file.id}/content`, new Uint8Array([255, 255, 255, 255, 1, 2, 3]));
    expect(garbage.statusCode).toBe(400);
    expect(garbage.json().error.code).toBe('invalid_update');
    expect((await a.put(`/api/files/${file.id}/content`, new Uint8Array())).statusCode).toBe(400);
    const json = await s.app.inject({
      method: 'PUT',
      url: `/api/files/${file.id}/content`,
      headers: { cookie: a.cookie!, 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(json.statusCode).toBe(415);
    expect(json.json().error.code).toBe('unsupported_media_type');
    const text = await a.put(`/api/files/${file.id}/content`, new Uint8Array([1]), 'text/plain');
    expect(text.statusCode).toBe(415);
    // stored content is untouched
    expect((await load(a, file.id)).getPages()).toHaveLength(1);
  });

  it('accepts bodies above the 1 MB JSON limit', async () => {
    const { a, file } = await setup();
    const doc = await load(a, file.id);
    const big = 'x'.repeat(3 * 1024 * 1024);
    const u = delta(doc, (d) => d.updateNode(d.getPages()[0].id, { name: big }));
    expect(u.byteLength).toBeGreaterThan(3 * 1024 * 1024);
    expect((await a.put(`/api/files/${file.id}/content`, u)).statusCode).toBe(200);
    expect((await load(a, file.id)).getPages()[0].name).toBe(big);
  });
});

describe('thumbnails', () => {
  it('stores a png, exposes thumbnailUrl, serves it back', async () => {
    const { a, file } = await setup();
    expect((await a.get(`/api/files/${file.id}/thumbnail`)).statusCode).toBe(404);
    const png = pngBytes(64, 48);
    expect((await a.put(`/api/files/${file.id}/thumbnail`, png, 'image/png')).statusCode).toBe(204);
    const res = await a.get(`/api/files/${file.id}/thumbnail`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(new Uint8Array(res.rawPayload)).toEqual(png);
    const meta = (await a.json<{ file: FileMeta }>(a.get(`/api/files/${file.id}`))).file;
    expect(meta.thumbnailUrl).toBe(`/api/files/${file.id}/thumbnail?v=${t}`);
  });

  it('rejects non-png and > 2 MB thumbnails', async () => {
    const { a, file } = await setup();
    const notPng = await a.put(`/api/files/${file.id}/thumbnail`, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), 'image/png');
    expect(notPng.statusCode).toBe(415);
    const jpegType = await a.put(`/api/files/${file.id}/thumbnail`, pngBytes(1, 1), 'image/jpeg');
    expect(jpegType.statusCode).toBe(415);
    const huge = new Uint8Array(2 * 1024 * 1024 + 10);
    huge.set(pngBytes(1, 1));
    const big = await a.put(`/api/files/${file.id}/thumbnail`, huge, 'image/png');
    expect(big.statusCode).toBe(413);
    expect(big.json().error.code).toBe('payload_too_large');
  });
});

describe('versions', () => {
  it('creates named versions, lists newest first, serves their content', async () => {
    const { a, file } = await setup();
    const v1 = (await a.json<{ version: Version }>(a.post(`/api/files/${file.id}/versions`, { label: 'First' }))).version;
    expect(v1).toMatchObject({ fileId: file.id, label: 'First', kind: 'named', createdBy: a.user.id, createdByName: 'A' });
    t += 1000;
    const doc = await load(a, file.id);
    await a.put(`/api/files/${file.id}/content`, delta(doc, (d) => d.createNode({ type: 'frame', parentId: d.getPages()[0].id, name: 'F' })));
    await a.post(`/api/files/${file.id}/versions`, { label: 'Second' });
    const { versions } = await a.json<{ versions: Version[] }>(a.get(`/api/files/${file.id}/versions`));
    expect(versions.map((v) => v.label)).toEqual(['Second', 'First']);

    const res = await a.get(`/api/files/${file.id}/versions/${v1.id}/content`);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    const snap = FacetDoc.fromState(new Uint8Array(res.rawPayload));
    expect([...snap.allNodes()].some((n) => n.name === 'F')).toBe(false);
    expect((await a.get(`/api/files/${file.id}/versions/nope/content`)).statusCode).toBe(404);
    expect((await a.post(`/api/files/${file.id}/versions`, { label: '' })).statusCode).toBe(400);
  });

  it('restore yields the snapshot, saves "Before restore" first, and stale clients converge', async () => {
    const { a, file } = await setup();
    const doc = await load(a, file.id);
    const page = doc.getPages()[0].id;
    let rectId = '';
    await a.put(
      `/api/files/${file.id}/content`,
      delta(doc, (d) => {
        rectId = d.createNode({ type: 'rectangle', parentId: page, name: 'Keep me', x: 10, width: 100 });
        d.setStyle({ id: 's1', kind: 'fill', name: 'Brand', fills: [] });
      }),
    );
    const snapVersion = (await a.json<{ version: Version }>(a.post(`/api/files/${file.id}/versions`, { label: 'Good' }))).version;
    const snapshotJSON = doc.toJSON();

    // diverge: edit, delete, add, restyle, comment
    t += 1000;
    await a.put(
      `/api/files/${file.id}/content`,
      delta(doc, (d) => {
        d.updateNode(rectId, { x: 999, name: 'Changed', opacity: 0.5 });
        d.createNode({ type: 'ellipse', parentId: page, name: 'Extra' });
        d.updateNode(page, { name: 'Renamed page' });
        d.deleteStyle('s1');
        d.setComment({
          id: 'c1', parentId: null, pageId: page, nodeId: null, x: 0, y: 0, authorId: a.user.id,
          authorName: 'A', body: 'hi', createdAt: t, editedAt: null, resolved: false,
        });
      }),
    );
    const liveBefore = (await load(a, file.id)).encodeState();
    // a second client holding the live (pre-restore) state
    const client = FacetDoc.fromState(liveBefore);
    let broadcast: Uint8Array | null = null;
    const unsubscribe = s.app.facet.collab.onRestore((fid, update) => {
      if (fid === file.id) broadcast = update;
    });

    const res = await a.post(`/api/files/${file.id}/versions/${snapVersion.id}/restore`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    unsubscribe();

    const restored = await load(a, file.id);
    expect(restored.toJSON()).toEqual(snapshotJSON);

    expect(broadcast).not.toBeNull();
    client.applyUpdate(broadcast!);
    expect(client.toJSON()).toEqual(snapshotJSON);

    const { versions } = await a.json<{ versions: Version[] }>(a.get(`/api/files/${file.id}/versions`));
    expect(versions[0]).toMatchObject({ label: BEFORE_RESTORE_LABEL, kind: 'auto' });
    const before = FacetDoc.fromState(
      new Uint8Array((await a.get(`/api/files/${file.id}/versions/${versions[0].id}/content`)).rawPayload),
    );
    expect(before.toJSON()).toEqual(FacetDoc.fromState(liveBefore).toJSON());
  });

  it('computeRestoreUpdate also converges when a client made concurrent edits to other nodes', () => {
    const base = FacetDoc.create();
    const page = base.getPages()[0].id;
    const a = base.createNode({ type: 'rectangle', parentId: page, name: 'A' });
    const snapshot = base.encodeState();
    base.updateNode(a, { name: 'A2' });
    base.createNode({ type: 'text', parentId: page, name: 'T' });
    const live = base.encodeState();
    const update = computeRestoreUpdate(live, snapshot);
    const restored = FacetDoc.fromState(live);
    restored.applyUpdate(update);
    expect(restored.toJSON()).toEqual(FacetDoc.fromState(snapshot).toJSON());
  });

  it('creates an auto version at most every 30 minutes of editing', async () => {
    const { a, file } = await setup();
    const doc = await load(a, file.id);
    const page = doc.getPages()[0].id;
    const edit = async (name: string) =>
      a.put(`/api/files/${file.id}/content`, delta(doc, (d) => d.updateNode(page, { name })));
    const autos = async () =>
      (await a.json<{ versions: Version[] }>(a.get(`/api/files/${file.id}/versions`))).versions.filter(
        (v) => v.label === AUTO_VERSION_LABEL,
      );

    await edit('1');
    t += 10 * MIN;
    await edit('2');
    expect(await autos()).toHaveLength(0);
    t += 21 * MIN; // 31 min after creation
    await edit('3');
    expect(await autos()).toHaveLength(1);
    t += 29 * MIN;
    await edit('4');
    expect(await autos()).toHaveLength(1);
    t += 2 * MIN;
    await edit('5');
    const list = await autos();
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ kind: 'auto', createdBy: a.user.id });
    // the auto version holds the content as of that save
    const snap = FacetDoc.fromState(
      new Uint8Array((await a.get(`/api/files/${file.id}/versions/${list[0].id}/content`)).rawPayload),
    );
    expect(snap.getPages()[0].name).toBe('5');
  });

  it('collab saveUpdate uses the same merge + auto version path', async () => {
    const { a, file } = await setup();
    const doc = await load(a, file.id);
    t += 31 * MIN;
    const { updatedAt } = s.app.facet.collab.saveUpdate(
      file.id,
      delta(doc, (d) => d.createNode({ type: 'rectangle', parentId: d.getPages()[0].id, name: 'From WS' })),
      a.user.id,
    );
    expect(updatedAt).toBe(t);
    const state = s.app.facet.collab.loadState(file.id)!;
    expect([...FacetDoc.fromState(state).allNodes()].some((n) => n.name === 'From WS')).toBe(true);
    const { versions } = await a.json<{ versions: Version[] }>(a.get(`/api/files/${file.id}/versions`));
    expect(versions).toHaveLength(1);
    expect(() => s.app.facet.collab.saveUpdate(file.id, new Uint8Array([255, 255, 255]), null)).toThrow();
    expect(s.app.facet.collab.loadState('missing')).toBeNull();
    expect(s.app.facet.collab.authenticate(a.cookie!)?.id).toBe(a.user.id);
    expect(s.app.facet.collab.authenticate('facet_session=nope')).toBeNull();
    expect(s.app.facet.collab.authenticate(undefined)).toBeNull();
  });
});
