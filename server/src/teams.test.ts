import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project, TeamMember } from '@facet/shared';
import { signup, startTestServer, type TestServer } from './test-utils';

let s: TestServer;
beforeEach(async () => {
  s = await startTestServer();
});
afterEach(async () => {
  await s.close();
});

describe('teams', () => {
  it('creates, lists (personal first), renames and deletes teams', async () => {
    const a = await signup(s.app, 'Ann');
    const team = await a.createTeam('Acme');
    expect(team).toMatchObject({ name: 'Acme', role: 'owner', personal: false });
    await a.createTeam('Beta');
    const teams = await a.teams();
    expect(teams.map((t) => t.personal)).toEqual([true, false, false]);
    expect(teams.slice(1).map((t) => t.name)).toEqual(['Acme', 'Beta']);

    const renamed = await a.patch(`/api/teams/${team.id}`, { name: 'Acme Inc' });
    expect(renamed.json().team.name).toBe('Acme Inc');

    const personal = await a.personalTeam();
    const delPersonal = await a.del(`/api/teams/${personal.id}`);
    expect(delPersonal.statusCode).toBe(400);
    expect(delPersonal.json().error.code).toBe('personal_team');

    expect((await a.del(`/api/teams/${team.id}`)).statusCode).toBe(204);
    expect((await a.teams()).map((t) => t.name)).not.toContain('Acme Inc');
  });

  it('manages members with owner-only rights', async () => {
    const owner = await signup(s.app, 'Owner');
    const ed = await signup(s.app, 'Ed');
    const vi = await signup(s.app, 'Vi');
    const team = await owner.createTeam('Studio');

    const missing = await owner.post(`/api/teams/${team.id}/members`, { email: 'ghost@example.com', role: 'editor' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('user_not_found');

    const added = await owner.post(`/api/teams/${team.id}/members`, { email: ed.user.email, role: 'editor' });
    expect(added.statusCode).toBe(200);
    expect(added.json().member).toMatchObject({ userId: ed.user.id, role: 'editor', name: 'Ed' });
    const again = await owner.post(`/api/teams/${team.id}/members`, { email: ed.user.email, role: 'viewer' });
    expect(again.statusCode).toBe(409);
    await owner.post(`/api/teams/${team.id}/members`, { email: vi.user.email, role: 'viewer' });

    // the editor can see the team and rename it, but cannot manage members or delete it
    expect((await ed.teams()).find((t) => t.id === team.id)?.role).toBe('editor');
    expect((await ed.patch(`/api/teams/${team.id}`, { name: 'Studio 2' })).statusCode).toBe(200);
    expect((await ed.post(`/api/teams/${team.id}/members`, { email: vi.user.email, role: 'editor' })).statusCode).toBe(403);
    expect((await ed.patch(`/api/teams/${team.id}/members/${vi.user.id}`, { role: 'editor' })).statusCode).toBe(403);
    expect((await ed.del(`/api/teams/${team.id}`)).statusCode).toBe(403);
    // viewers cannot rename
    expect((await vi.patch(`/api/teams/${team.id}`, { name: 'X' })).statusCode).toBe(403);

    const members = (await owner.json<{ members: TeamMember[] }>(owner.get(`/api/teams/${team.id}/members`))).members;
    expect(members.map((m) => m.role)).toEqual(['owner', 'editor', 'viewer']);

    const promoted = await owner.patch(`/api/teams/${team.id}/members/${vi.user.id}`, { role: 'editor' });
    expect(promoted.json().member.role).toBe('editor');

    // the last owner cannot demote themselves or leave
    const demote = await owner.patch(`/api/teams/${team.id}/members/${owner.user.id}`, { role: 'editor' });
    expect(demote.statusCode).toBe(400);
    expect(demote.json().error.code).toBe('last_owner');
    expect((await owner.del(`/api/teams/${team.id}/members/${owner.user.id}`)).statusCode).toBe(400);

    // members can leave; others cannot remove members unless owner
    expect((await ed.del(`/api/teams/${team.id}/members/${vi.user.id}`)).statusCode).toBe(403);
    expect((await vi.del(`/api/teams/${team.id}/members/${vi.user.id}`)).statusCode).toBe(204);
    expect((await owner.del(`/api/teams/${team.id}/members/${ed.user.id}`)).statusCode).toBe(204);
    expect((await ed.teams()).some((t) => t.id === team.id)).toBe(false);
  });

  it('hides teams from non-members (404) and keeps personal teams private', async () => {
    const a = await signup(s.app, 'A');
    const b = await signup(s.app, 'B');
    const team = await a.createTeam('Private');
    expect((await b.get(`/api/teams/${team.id}/members`)).statusCode).toBe(404);
    expect((await b.get(`/api/teams/${team.id}/projects`)).statusCode).toBe(404);
    expect((await b.patch(`/api/teams/${team.id}`, { name: 'hack' })).statusCode).toBe(404);
    const personal = await a.personalTeam();
    const add = await a.post(`/api/teams/${personal.id}/members`, { email: b.user.email, role: 'editor' });
    expect(add.statusCode).toBe(400);
    expect(add.json().error.code).toBe('personal_team');
  });
});

describe('projects', () => {
  it('creates, lists, renames and deletes projects; Drafts cannot be deleted', async () => {
    const a = await signup(s.app, 'A');
    const team = await a.createTeam('T');
    const p = await a.createProject(team.id, 'Website');
    expect(p).toMatchObject({ name: 'Website', teamId: team.id, isDrafts: false, fileCount: 0 });
    await a.createFile(p.id, 'Home');
    await a.createFile(p.id, 'About');
    const list = (await a.json<{ projects: Project[] }>(a.get(`/api/teams/${team.id}/projects`))).projects;
    expect(list).toHaveLength(1);
    expect(list[0].fileCount).toBe(2);

    const renamed = await a.patch(`/api/projects/${p.id}`, { name: 'Site' });
    expect(renamed.json().project.name).toBe('Site');

    const drafts = await a.drafts();
    const delDrafts = await a.del(`/api/projects/${drafts.id}`);
    expect(delDrafts.statusCode).toBe(400);
    expect(delDrafts.json().error.code).toBe('drafts_project');

    // deleting a project moves its files to trash
    expect((await a.del(`/api/projects/${p.id}`)).statusCode).toBe(204);
    expect((await a.json<{ projects: Project[] }>(a.get(`/api/teams/${team.id}/projects`))).projects).toHaveLength(0);
    const trash = await a.listFiles('?trash=1');
    expect(trash.map((f) => f.name).sort()).toEqual(['About', 'Home']);

    // restoring one of them brings the project back
    await a.json(a.post(`/api/files/${trash[0].id}/restore`));
    const back = (await a.json<{ projects: Project[] }>(a.get(`/api/teams/${team.id}/projects`))).projects;
    expect(back.map((x) => x.id)).toEqual([p.id]);
    expect(back[0].fileCount).toBe(1);
  });

  it('requires editor rights on the team', async () => {
    const owner = await signup(s.app, 'O');
    const viewer = await signup(s.app, 'V');
    const team = await owner.createTeam('T');
    await owner.post(`/api/teams/${team.id}/members`, { email: viewer.user.email, role: 'viewer' });
    const p = await owner.createProject(team.id, 'P');
    expect((await viewer.post('/api/projects', { teamId: team.id, name: 'X' })).statusCode).toBe(403);
    expect((await viewer.patch(`/api/projects/${p.id}`, { name: 'X' })).statusCode).toBe(403);
    expect((await viewer.del(`/api/projects/${p.id}`)).statusCode).toBe(403);
    expect((await viewer.get(`/api/teams/${team.id}/projects`)).statusCode).toBe(200);
    const stranger = await signup(s.app, 'S');
    expect((await stranger.patch(`/api/projects/${p.id}`, { name: 'X' })).statusCode).toBe(404);
  });

  it('deleting a team removes its projects and files', async () => {
    const a = await signup(s.app, 'A');
    const team = await a.createTeam('Gone');
    const p = await a.createProject(team.id, 'P');
    const f = await a.createFile(p.id, 'F');
    expect((await a.del(`/api/teams/${team.id}`)).statusCode).toBe(204);
    expect((await a.get(`/api/files/${f.id}`)).statusCode).toBe(404);
    expect(s.app.facet.db.get('SELECT 1 FROM projects WHERE id = ?', p.id)).toBeUndefined();
  });
});
