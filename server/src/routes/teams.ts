import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { Project, Role, Team, TeamMember } from '@facet/shared';
import { currentUser, type AppContext } from '../context';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../errors';
import type { ProjectRow } from '../permissions';
import { deleteAssetFilesFor } from './assets';

const name = z.string().trim().min(1).max(100);
const memberRole = z.enum(['editor', 'viewer']);
const anyRole = z.enum(['owner', 'editor', 'viewer']);

const CreateTeamBody = z.object({ name });
const UpdateTeamBody = z.object({ name });
const AddMemberBody = z.object({ email: z.string().trim().toLowerCase().max(254), role: memberRole });
const UpdateMemberBody = z.object({ role: anyRole });
const CreateProjectBody = z.object({ teamId: z.string().min(1).max(64), name });
const UpdateProjectBody = z.object({ name });

interface TeamRow {
  id: string;
  name: string;
  personal: number;
  created_at: number;
  role: Role;
}

const toTeam = (r: TeamRow): Team => ({
  id: r.id,
  name: r.name,
  role: r.role,
  personal: !!r.personal,
  createdAt: r.created_at,
});

interface MemberRow {
  user_id: string;
  email: string;
  name: string;
  avatar_color: string;
  role: Role;
}

const toMember = (r: MemberRow): TeamMember => ({
  userId: r.user_id,
  email: r.email,
  name: r.name,
  avatarColor: r.avatar_color,
  role: r.role,
});

export function registerTeamRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, perms } = ctx;

  const getTeam = (userId: string, teamId: string): Team => {
    const row = db.get<TeamRow>(
      `SELECT t.*, m.role FROM teams t JOIN team_members m ON m.team_id = t.id AND m.user_id = ? WHERE t.id = ?`,
      userId,
      teamId,
    );
    if (!row) throw notFound('Team');
    return toTeam(row);
  };

  const getMember = (teamId: string, userId: string): TeamMember | null => {
    const row = db.get<MemberRow>(
      `SELECT m.user_id, u.email, u.name, u.avatar_color, m.role
         FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? AND m.user_id = ?`,
      teamId,
      userId,
    );
    return row ? toMember(row) : null;
  };

  const ownerCount = (teamId: string) =>
    db.get<{ n: number }>("SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'owner'", teamId)!.n;

  const assertNotPersonal = (teamId: string, message: string) => {
    if (getTeamPersonal(teamId)) throw badRequest(message, 'personal_team');
  };
  const getTeamPersonal = (teamId: string) =>
    !!db.get<{ personal: number }>('SELECT personal FROM teams WHERE id = ?', teamId)?.personal;

  app.get('/api/teams', async (req) => {
    const user = currentUser(req);
    const rows = db.all<TeamRow>(
      `SELECT t.*, m.role FROM teams t JOIN team_members m ON m.team_id = t.id
        WHERE m.user_id = ? ORDER BY t.personal DESC, t.name COLLATE NOCASE, t.created_at`,
      user.id,
    );
    return { teams: rows.map(toTeam) };
  });

  app.post('/api/teams', async (req) => {
    const user = currentUser(req);
    const body = CreateTeamBody.parse(req.body);
    const id = nanoid(16);
    const t = ctx.now();
    db.tx(() => {
      db.run('INSERT INTO teams (id, name, personal, created_at) VALUES (?, ?, 0, ?)', id, body.name, t);
      db.run('INSERT INTO team_members (team_id, user_id, role, created_at) VALUES (?, ?, ?, ?)', id, user.id, 'owner', t);
    });
    return { team: getTeam(user.id, id) };
  });

  app.patch<{ Params: { teamId: string } }>('/api/teams/:teamId', async (req) => {
    const user = currentUser(req);
    perms.requireTeamRole(user.id, req.params.teamId, 'editor');
    const body = UpdateTeamBody.parse(req.body);
    db.run('UPDATE teams SET name = ? WHERE id = ?', body.name, req.params.teamId);
    return { team: getTeam(user.id, req.params.teamId) };
  });

  app.delete<{ Params: { teamId: string } }>('/api/teams/:teamId', async (req, reply) => {
    const user = currentUser(req);
    const { teamId } = req.params;
    perms.requireTeamRole(user.id, teamId, 'owner');
    assertNotPersonal(teamId, 'Your personal team cannot be deleted');
    const fileIds = db
      .all<{ id: string }>('SELECT f.id FROM files f JOIN projects p ON p.id = f.project_id WHERE p.team_id = ?', teamId)
      .map((r) => r.id);
    const orphanAssets = db.tx(() => {
      const orphans = collectOrphanAssets(ctx, fileIds);
      db.run('DELETE FROM teams WHERE id = ?', teamId);
      return orphans;
    });
    deleteAssetFilesFor(ctx, orphanAssets);
    return reply.status(204).send();
  });

  // ---- members ----

  app.get<{ Params: { teamId: string } }>('/api/teams/:teamId/members', async (req) => {
    const user = currentUser(req);
    perms.requireTeamRole(user.id, req.params.teamId, 'viewer');
    const rows = db.all<MemberRow>(
      `SELECT m.user_id, u.email, u.name, u.avatar_color, m.role
         FROM team_members m JOIN users u ON u.id = m.user_id
        WHERE m.team_id = ?
        ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.name COLLATE NOCASE`,
      req.params.teamId,
    );
    return { members: rows.map(toMember) };
  });

  app.post<{ Params: { teamId: string } }>('/api/teams/:teamId/members', async (req) => {
    const user = currentUser(req);
    const { teamId } = req.params;
    perms.requireTeamRole(user.id, teamId, 'owner');
    assertNotPersonal(teamId, 'Personal teams cannot have other members');
    const body = AddMemberBody.parse(req.body);
    const target = db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', body.email);
    if (!target) throw new HttpError(404, 'user_not_found', 'No account with that email');
    if (perms.getTeamRole(target.id, teamId)) throw conflict('already_member', 'That person is already in this team');
    db.run(
      'INSERT INTO team_members (team_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
      teamId,
      target.id,
      body.role,
      ctx.now(),
    );
    return { member: getMember(teamId, target.id)! };
  });

  app.patch<{ Params: { teamId: string; userId: string } }>('/api/teams/:teamId/members/:userId', async (req) => {
    const user = currentUser(req);
    const { teamId, userId } = req.params;
    perms.requireTeamRole(user.id, teamId, 'owner');
    assertNotPersonal(teamId, 'Personal team roles cannot be changed');
    const body = UpdateMemberBody.parse(req.body);
    const current = perms.getTeamRole(userId, teamId);
    if (!current) throw notFound('Member');
    if (current === 'owner' && body.role !== 'owner' && ownerCount(teamId) <= 1) {
      throw badRequest('A team needs at least one owner', 'last_owner');
    }
    db.run('UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?', body.role, teamId, userId);
    return { member: getMember(teamId, userId)! };
  });

  app.delete<{ Params: { teamId: string; userId: string } }>('/api/teams/:teamId/members/:userId', async (req, reply) => {
    const user = currentUser(req);
    const { teamId, userId } = req.params;
    const myRole = perms.requireTeamRole(user.id, teamId, 'viewer');
    if (userId !== user.id && myRole !== 'owner') throw forbidden();
    assertNotPersonal(teamId, 'You cannot leave your personal team');
    const target = perms.getTeamRole(userId, teamId);
    if (!target) throw notFound('Member');
    if (target === 'owner' && ownerCount(teamId) <= 1) throw badRequest('A team needs at least one owner', 'last_owner');
    db.run('DELETE FROM team_members WHERE team_id = ? AND user_id = ?', teamId, userId);
    return reply.status(204).send();
  });

  // ---- projects ----

  const toProject = (r: ProjectRow & { file_count: number }): Project => ({
    id: r.id,
    teamId: r.team_id,
    name: r.name,
    isDrafts: !!r.is_drafts,
    fileCount: r.file_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });

  const PROJECT_SELECT = `SELECT p.*, (SELECT COUNT(*) FROM files f WHERE f.project_id = p.id AND f.deleted_at IS NULL) AS file_count
    FROM projects p`;

  const getProject = (projectId: string): Project =>
    toProject(db.get<ProjectRow & { file_count: number }>(`${PROJECT_SELECT} WHERE p.id = ?`, projectId)!);

  app.get<{ Params: { teamId: string } }>('/api/teams/:teamId/projects', async (req) => {
    const user = currentUser(req);
    perms.requireTeamRole(user.id, req.params.teamId, 'viewer');
    const rows = db.all<ProjectRow & { file_count: number }>(
      `${PROJECT_SELECT} WHERE p.team_id = ? AND p.deleted_at IS NULL
        ORDER BY p.is_drafts DESC, p.name COLLATE NOCASE, p.created_at`,
      req.params.teamId,
    );
    return { projects: rows.map(toProject) };
  });

  app.post('/api/projects', async (req) => {
    const user = currentUser(req);
    const body = CreateProjectBody.parse(req.body);
    perms.requireTeamRole(user.id, body.teamId, 'editor');
    const id = nanoid(16);
    const t = ctx.now();
    db.run(
      'INSERT INTO projects (id, team_id, name, is_drafts, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
      id,
      body.teamId,
      body.name,
      t,
      t,
    );
    return { project: getProject(id) };
  });

  app.patch<{ Params: { projectId: string } }>('/api/projects/:projectId', async (req) => {
    const user = currentUser(req);
    perms.requireProjectRole(user.id, req.params.projectId, 'editor');
    const body = UpdateProjectBody.parse(req.body);
    db.run('UPDATE projects SET name = ?, updated_at = ? WHERE id = ?', body.name, ctx.now(), req.params.projectId);
    return { project: getProject(req.params.projectId) };
  });

  app.delete<{ Params: { projectId: string } }>('/api/projects/:projectId', async (req, reply) => {
    const user = currentUser(req);
    const { project } = perms.requireProjectRole(user.id, req.params.projectId, 'editor');
    if (project.is_drafts) throw badRequest('The Drafts project cannot be deleted', 'drafts_project');
    const t = ctx.now();
    // Soft delete: files go to trash; restoring one of them brings the project back.
    db.tx(() => {
      db.run('UPDATE files SET deleted_at = ? WHERE project_id = ? AND deleted_at IS NULL', t, project.id);
      db.run('UPDATE projects SET deleted_at = ?, updated_at = ? WHERE id = ?', t, t, project.id);
    });
    return reply.status(204).send();
  });
}

/**
 * Asset ids referenced only by `fileIds` (so they become garbage once those files are deleted). Call inside the
 * same transaction as the delete.
 */
export function collectOrphanAssets(ctx: AppContext, fileIds: string[]): string[] {
  if (!fileIds.length) return [];
  const set = new Set(fileIds);
  const out: string[] = [];
  const candidates = new Set<string>();
  for (const id of fileIds) {
    for (const r of ctx.db.all<{ asset_id: string }>('SELECT asset_id FROM asset_refs WHERE file_id = ?', id)) {
      candidates.add(r.asset_id);
    }
  }
  for (const assetId of candidates) {
    const refs = ctx.db.all<{ file_id: string }>('SELECT file_id FROM asset_refs WHERE asset_id = ?', assetId);
    if (refs.every((r) => set.has(r.file_id))) out.push(assetId);
  }
  for (const assetId of out) ctx.db.run('DELETE FROM assets WHERE id = ?', assetId);
  return out;
}
