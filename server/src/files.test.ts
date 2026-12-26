import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { FacetDoc, type FileMeta } from '@facet/shared';
import { signup, startTestServer, type TestServer } from './test-utils';

let s: TestServer;
let t = 1_700_000_000_000;
beforeEach(async () => {
  s = await startTestServer({ now: () => t });
});
afterEach(async () => {
  await s.close();
});
const tick = (ms = 1000) => (t += ms);

describe('files', () => {
  it('creates a file with default name and an empty FacetDoc with one page', async () => {
    const a = await signup(s.app, 'A');
    const drafts = await a.drafts();
    const file = await a.createFile(drafts.id);
    expect(file).toMatchObject({
      name: 'Untitled',
      projectId: drafts.id,
      ownerId: a.user.id,
      role: 'owner',
      linkAccess: 'none',
      starred: false,
      thumbnailUrl: null,
      deletedAt: null,
    });
    const res = await a.get(`/api/files/${file.id}/content`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    const doc = FacetDoc.fromState(new Uint8Array(res.rawPayload));
    expect(doc.getPages()).toHaveLength(1);
  });

  it('GET records lastOpenedAt; recent lists opened files newest first', async () => {
    const a = await signup(s.app, 'A');
    const drafts = await a.drafts();
    const f1 = await a.createFile(drafts.id, 'One');
    const f2 = await a.createFile(drafts.id, 'Two');
    await a.createFile(drafts.id, 'Never opened');
    tick();
    const opened = await a.json<{ file: FileMeta }>(a.get(`/api/files/${f1.id}`));
    expect(opened.file.lastOpenedAt).toBe(t);
    tick();
    await a.get(`/api/files/${f2.id}`);
    expect((await a.listFiles('?recent=1')).map((f) => f.name)).toEqual(['Two', 'One']);
    tick();
    await a.get(`/api/files/${f1.id}`);
    expect((await a.listFiles('?recent=1')).map((f) => f.name)).toEqual(['One', 'Two']);
  });

  it('renames, stars (per user), moves between projects, and sorts', async () => {
    const a = await signup(s.app, 'A');
    const drafts = await a.drafts();
    const team = await a.createTeam('T');
    const proj = await a.createProject(team.id, 'P');
    const f1 = await a.createFile(drafts.id, 'banana');
    tick();
    const f2 = await a.createFile(drafts.id, 'Apple');
    tick();
    const f3 = await a.createFile(drafts.id, 'cherry');

    tick();
    const renamed = await a.json<{ file: FileMeta }>(a.patch(`/api/files/${f1.id}`, { name: 'Banana' }));
    expect(renamed.file.name).toBe('Banana');
    expect(renamed.file.updatedAt).toBe(t);

    expect((await a.listFiles(`?projectId=${drafts.id}&sort=name`)).map((f) => f.name)).toEqual(['Apple', 'Banana', 'cherry']);
    expect((await a.listFiles(`?projectId=${drafts.id}&sort=created`)).map((f) => f.name)).toEqual(['cherry', 'Apple', 'Banana']);
    expect((await a.listFiles(`?projectId=${drafts.id}`)).map((f) => f.name)).toEqual(['Banana', 'cherry', 'Apple']);

    await a.json(a.patch(`/api/files/${f2.id}`, { starred: true }));
    expect((await a.listFiles('?starred=1')).map((f) => f.id)).toEqual([f2.id]);
    const unstar = await a.json<{ file: FileMeta }>(a.patch(`/api/files/${f2.id}`, { starred: false }));
    expect(unstar.file.starred).toBe(false);

    const moved = await a.json<{ file: FileMeta }>(a.patch(`/api/files/${f3.id}`, { projectId: proj.id }));
    expect(moved.file).toMatchObject({ projectId: proj.id, teamId: team.id });
    expect((await a.listFiles(`?teamId=${team.id}`)).map((f) => f.id)).toEqual([f3.id]);
  });

  it('move requires editor rights on the destination project', async () => {
    const a = await signup(s.app, 'A');
    const b = await signup(s.app, 'B');
    const team = await b.createTeam('B team');
    const bp = await b.createProject(team.id, 'BP');
    await b.post(`/api/teams/${team.id}/members`, { email: a.user.email, role: 'viewer' });
    const f = await a.createFile((await a.drafts()).id, 'Mine');
    expect((await a.patch(`/api/files/${f.id}`, { projectId: bp.id })).statusCode).toBe(403);
    // someone else's personal Drafts is invisible
    expect((await a.patch(`/api/files/${f.id}`, { projectId: (await b.drafts()).id })).statusCode).toBe(404);
  });

  it('search is case-insensitive across accessible files and treats % and _ literally', async () => {
    const a = await signup(s.app, 'A');
    const b = await signup(s.app, 'B');
    const drafts = await a.drafts();
    await a.createFile(drafts.id, 'Landing Page');
    await a.createFile(drafts.id, 'Mobile app');
    await a.createFile(drafts.id, '100% done_v2');
    await b.createFile((await b.drafts()).id, 'Landing (B)');
    expect((await a.listFiles('?q=landing')).map((f) => f.name)).toEqual(['Landing Page']);
    expect((await a.listFiles('?q=%25')).map((f) => f.name)).toEqual(['100% done_v2']);
    expect((await a.listFiles('?q=_')).map((f) => f.name)).toEqual(['100% done_v2']);
    expect(await a.listFiles('?q=zzz')).toEqual([]);
  });

  it('trash: soft delete, list, restore, permanent delete', async () => {
    const a = await signup(s.app, 'A');
    const drafts = await a.drafts();
    const f = await a.createFile(drafts.id, 'Doomed');
    const keep = await a.createFile(drafts.id, 'Keep');

    const permanentTooEarly = await a.del(`/api/files/${f.id}?permanent=1`);
    expect(permanentTooEarly.statusCode).toBe(409);
    expect(permanentTooEarly.json().error.code).toBe('not_in_trash');

    expect((await a.del(`/api/files/${f.id}`)).statusCode).toBe(204);
    expect((await a.listFiles()).map((x) => x.id)).toEqual([keep.id]);
    expect((await a.listFiles(`?projectId=${drafts.id}`)).map((x) => x.id)).toEqual([keep.id]);
    expect((await a.listFiles('?q=Doomed'))).toEqual([]);
    const trash = await a.listFiles('?trash=1');
    expect(trash.map((x) => x.id)).toEqual([f.id]);
    expect(trash[0].deletedAt).toBe(t);
    expect((await a.drafts()).fileCount).toBe(1);

    const restored = await a.json<{ file: FileMeta }>(a.post(`/api/files/${f.id}/restore`));
    expect(restored.file.deletedAt).toBeNull();
    expect(await a.listFiles('?trash=1')).toEqual([]);

    await a.del(`/api/files/${f.id}`);
    expect((await a.del(`/api/files/${f.id}?permanent=1`)).statusCode).toBe(204);
    expect((await a.get(`/api/files/${f.id}`)).statusCode).toBe(404);
    expect(s.app.facet.db.get('SELECT 1 FROM file_content WHERE file_id = ?', f.id)).toBeUndefined();
  });

  it('duplicate copies content into "<name> (copy)" in the same project', async () => {
    const a = await signup(s.app, 'A');
    const drafts = await a.drafts();
    const f = await a.createFile(drafts.id, 'Design');
    const doc = FacetDoc.fromState(new Uint8Array((await a.get(`/api/files/${f.id}/content`)).rawPayload));
    const page = doc.getPages()[0];
    const sv = Y.encodeStateVector(doc.ydoc);
    doc.createNode({ type: 'rectangle', parentId: page.id, name: 'Box', width: 10, height: 10 });
    const update = Y.encodeStateAsUpdate(doc.ydoc, sv);
    expect((await a.put(`/api/files/${f.id}/content`, update)).statusCode).toBe(200);

    const dup = await a.json<{ file: FileMeta }>(a.post(`/api/files/${f.id}/duplicate`));
    expect(dup.file).toMatchObject({ name: 'Design (copy)', projectId: drafts.id, ownerId: a.user.id });
    expect(dup.file.id).not.toBe(f.id);
    const copy = FacetDoc.fromState(new Uint8Array((await a.get(`/api/files/${dup.file.id}/content`)).rawPayload));
    expect(copy.toJSON()).toEqual(doc.toJSON());
    expect([...copy.allNodes()].some((n) => n.name === 'Box')).toBe(true);
  });

  it('a viewer duplicating a shared file gets the copy in their own Drafts', async () => {
    const a = await signup(s.app, 'A');
    const b = await signup(s.app, 'B');
    const f = await a.createFile((await a.drafts()).id, 'Shared');
    await a.post(`/api/files/${f.id}/shares`, { email: b.user.email, role: 'viewer' });
    const dup = await b.json<{ file: FileMeta }>(b.post(`/api/files/${f.id}/duplicate`));
    expect(dup.file).toMatchObject({ projectId: (await b.drafts()).id, ownerId: b.user.id, role: 'owner' });
  });

  it('sharedWithMe lists files shared directly or opened via link, but not team files', async () => {
    const a = await signup(s.app, 'A');
    const b = await signup(s.app, 'B');
    const drafts = await a.drafts();
    const shared = await a.createFile(drafts.id, 'Direct');
    const linked = await a.createFile(drafts.id, 'Linked');
    await a.createFile(drafts.id, 'Private');
    await b.createFile((await b.drafts()).id, 'B own');
    await a.post(`/api/files/${shared.id}/shares`, { email: b.user.email, role: 'viewer' });
    await a.patch(`/api/files/${linked.id}`, { linkAccess: 'view' });

    expect((await b.listFiles('?sharedWithMe=1')).map((f) => f.name)).toEqual(['Direct']);
    await b.get(`/api/files/${linked.id}`); // open via link
    expect((await b.listFiles('?sharedWithMe=1&sort=name')).map((f) => f.name)).toEqual(['Direct', 'Linked']);
    expect((await b.listFiles('?sort=name')).map((f) => f.name)).toEqual(['B own', 'Direct', 'Linked']);
  });

  it('validates bodies and queries', async () => {
    const a = await signup(s.app, 'A');
    expect((await a.post('/api/files', {})).statusCode).toBe(400);
    expect((await a.post('/api/files', { projectId: 'nope' })).statusCode).toBe(404);
    expect((await a.get('/api/files?sort=bogus')).statusCode).toBe(400);
    const f = await a.createFile((await a.drafts()).id);
    const bad = await a.patch(`/api/files/${f.id}`, { linkAccess: 'everyone' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('invalid_request');
    expect((await a.patch(`/api/files/${f.id}`, { name: '' })).statusCode).toBe(400);
  });
});
