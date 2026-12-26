import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { FileMeta, Role, User } from '@facet/shared';
import { computeFileRole, maxRole } from './permissions';
import { pngBytes, signup, startTestServer, type Client, type TestServer } from './test-utils';

describe('role math', () => {
  it('takes the max of team, share and link roles', () => {
    expect(maxRole(null, undefined)).toBeNull();
    expect(maxRole('viewer', 'editor')).toBe('editor');
    expect(maxRole('owner', 'viewer')).toBe('owner');
    expect(computeFileRole(null, null, 'none', null)).toBeNull();
    expect(computeFileRole(null, null, 'view', null)).toBe('viewer');
    expect(computeFileRole(null, null, 'edit', null)).toBe('editor');
    expect(computeFileRole('viewer', null, 'edit', null)).toBe('editor');
    expect(computeFileRole(null, 'editor', 'view', null)).toBe('editor');
    expect(computeFileRole('owner', 'viewer', 'none', null)).toBe('owner');
    // link access does not apply to trashed files
    expect(computeFileRole(null, null, 'edit', 123)).toBeNull();
    expect(computeFileRole('editor', null, 'none', 123)).toBe('editor');
  });
});

type Who = 'teamOwner' | 'teamEditor' | 'teamViewer' | 'shareEditor' | 'shareViewer' | 'linkView' | 'linkEdit' | 'none';

describe('permission matrix over HTTP', () => {
  let s: TestServer;
  const clients = {} as Record<Who, Client & { user: User }>;
  const files = {} as Record<Who, FileMeta>;
  let owner: Client & { user: User };

  /** One file per actor so link settings do not interfere. */
  beforeAll(async () => {
    s = await startTestServer();
    owner = await signup(s.app, 'Owner');
    const team = await owner.createTeam('Matrix');
    const project = await owner.createProject(team.id, 'P');
    for (const who of ['teamEditor', 'teamViewer', 'shareEditor', 'shareViewer', 'linkView', 'linkEdit', 'none'] as Who[]) {
      clients[who] = await signup(s.app, who);
    }
    clients.teamOwner = owner;
    await owner.post(`/api/teams/${team.id}/members`, { email: clients.teamEditor.user.email, role: 'editor' });
    await owner.post(`/api/teams/${team.id}/members`, { email: clients.teamViewer.user.email, role: 'viewer' });
    for (const who of Object.keys(clients) as Who[]) {
      const f = await owner.createFile(project.id, `file-${who}`);
      files[who] = f;
      if (who === 'shareEditor' || who === 'shareViewer') {
        const role = who === 'shareEditor' ? 'editor' : 'viewer';
        await owner.post(`/api/files/${f.id}/shares`, { email: clients[who].user.email, role });
      }
      if (who === 'linkView') await owner.patch(`/api/files/${f.id}`, { linkAccess: 'view' });
      if (who === 'linkEdit') await owner.patch(`/api/files/${f.id}`, { linkAccess: 'edit' });
    }
  });
  afterAll(async () => {
    await s.close();
  });

  const expected: Record<Who, Role | null> = {
    teamOwner: 'owner',
    teamEditor: 'editor',
    teamViewer: 'viewer',
    shareEditor: 'editor',
    shareViewer: 'viewer',
    linkView: 'viewer',
    linkEdit: 'editor',
    none: null,
  };

  const emptyUpdate = () => Y.encodeStateAsUpdate(new Y.Doc());

  for (const who of Object.keys(expected) as Who[]) {
    const role = expected[who];
    const canView = role !== null;
    const canEdit = role === 'editor' || role === 'owner';
    const deny = canView ? 403 : 404;

    it(`${who} → ${role ?? 'no access'}`, async () => {
      const c = clients[who];
      const f = files[who];
      const meta = await c.get(`/api/files/${f.id}`);
      expect(meta.statusCode).toBe(canView ? 200 : 404);
      if (canView) expect(meta.json().file.role).toBe(role);
      expect(s.app.facet.collab.getFileRole(c.user.id, f.id)).toBe(role);

      expect((await c.get(`/api/files/${f.id}/content`)).statusCode).toBe(canView ? 200 : 404);
      expect((await c.get(`/api/files/${f.id}/versions`)).statusCode).toBe(canView ? 200 : 404);
      expect((await c.get(`/api/files/${f.id}/shares`)).statusCode).toBe(canView ? 200 : 404);
      expect((await c.put(`/api/files/${f.id}/content`, emptyUpdate())).statusCode).toBe(canEdit ? 200 : deny);
      expect((await c.put(`/api/files/${f.id}/thumbnail`, pngBytes(4, 4), 'image/png')).statusCode).toBe(canEdit ? 204 : deny);
      expect((await c.post(`/api/files/${f.id}/versions`, { label: 'v' })).statusCode).toBe(canEdit ? 200 : deny);
      expect((await c.upload(`/api/files/${f.id}/assets`, pngBytes(2, 2))).statusCode).toBe(canEdit ? 200 : deny);
      expect((await c.patch(`/api/files/${f.id}`, { name: `renamed-${who}` })).statusCode).toBe(canEdit ? 200 : deny);
      // starring is personal and allowed for any viewer
      expect((await c.patch(`/api/files/${f.id}`, { starred: true })).statusCode).toBe(canView ? 200 : 404);
      const share = await c.post(`/api/files/${f.id}/shares`, { email: clients.none.user.email, role: 'viewer' });
      expect(share.statusCode).toBe(canEdit ? 200 : deny);
      if (canEdit) await c.del(`/api/files/${f.id}/shares/${clients.none.user.id}`);
    });
  }

  it('team viewers cannot delete files; editors can, and trashed files lose link access', async () => {
    expect((await clients.teamViewer.del(`/api/files/${files.teamOwner.id}`)).statusCode).toBe(403);
    // on a link-edit file the team viewer is an editor (max of team and link role)
    const f = files.linkEdit;
    expect((await clients.teamViewer.get(`/api/files/${f.id}`)).json().file.role).toBe('editor');
    expect((await clients.teamEditor.del(`/api/files/${f.id}`)).statusCode).toBe(204);
    expect((await clients.linkEdit.get(`/api/files/${f.id}`)).statusCode).toBe(404);
    expect((await clients.teamEditor.post(`/api/files/${f.id}/restore`)).statusCode).toBe(200);
    expect((await clients.linkEdit.get(`/api/files/${f.id}`)).statusCode).toBe(200);
  });

  it('turning link access off revokes it', async () => {
    const f = files.linkView;
    await owner.patch(`/api/files/${f.id}`, { linkAccess: 'none' });
    expect((await clients.linkView.get(`/api/files/${f.id}`)).statusCode).toBe(404);
    expect(await clients.linkView.listFiles()).toEqual([]);
  });

  it('a user can remove their own share', async () => {
    const f = files.shareViewer;
    const me = clients.shareViewer.user.id;
    expect((await clients.shareViewer.del(`/api/files/${f.id}/shares/${me}`)).statusCode).toBe(204);
    expect((await clients.shareViewer.get(`/api/files/${f.id}`)).statusCode).toBe(404);
  });

  it('shares endpoint lists shares and link access; unknown emails are 404 user_not_found', async () => {
    const f = files.shareEditor;
    const res = await owner.get(`/api/files/${f.id}/shares`);
    expect(res.json()).toEqual({
      shares: [expect.objectContaining({ userId: clients.shareEditor.user.id, role: 'editor' })],
      linkAccess: 'none',
    });
    const missing = await owner.post(`/api/files/${f.id}/shares`, { email: 'ghost@example.com', role: 'viewer' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('user_not_found');
  });
});
