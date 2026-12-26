// The one place that decides who may do what. See docs/API.md "Sharing & permissions".
//
// Effective file role = max(team role, file share role, link role). A team owner is owner of every file in the team.
// Link access (view → viewer, edit → editor) applies to any signed-in user, except on trashed files.
// Users with no role on a file get 404 (not 403), so file ids cannot be probed.
import type { FileKind, LinkAccess, Role } from '@facet/shared';
import type { Db } from './db';
import { forbidden, notFound } from './errors';

const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

export function maxRole(...roles: (Role | null | undefined)[]): Role | null {
  let best: Role | null = null;
  for (const r of roles) if (r && (!best || RANK[r] > RANK[best])) best = r;
  return best;
}

export function atLeast(role: Role | null | undefined, min: Role): boolean {
  return !!role && RANK[role] >= RANK[min];
}

export function linkRole(link: LinkAccess): Role | null {
  return link === 'edit' ? 'editor' : link === 'view' ? 'viewer' : null;
}

export function computeFileRole(
  teamRole: Role | null | undefined,
  shareRole: Role | null | undefined,
  link: LinkAccess,
  deletedAt: number | null | undefined,
): Role | null {
  return maxRole(teamRole, shareRole, deletedAt ? null : linkRole(link));
}

export interface FileAccessRow {
  id: string;
  kind: FileKind;
  project_id: string;
  team_id: string;
  name: string;
  owner_id: string;
  link_access: LinkAccess;
  deleted_at: number | null;
  team_role: Role | null;
  share_role: Role | null;
}

export interface ProjectRow {
  id: string;
  team_id: string;
  name: string;
  is_drafts: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export class Permissions {
  constructor(private readonly db: Db) {}

  getTeamRole(userId: string, teamId: string): Role | null {
    const row = this.db.get<{ role: Role }>(
      'SELECT role FROM team_members WHERE team_id = ? AND user_id = ?',
      teamId,
      userId,
    );
    return row?.role ?? null;
  }

  private fileAccess(userId: string, fileId: string): FileAccessRow | undefined {
    return this.db.get<FileAccessRow>(
      `SELECT f.id, f.kind, f.project_id, p.team_id, f.name, f.owner_id, f.link_access, f.deleted_at,
              tm.role AS team_role, fs.role AS share_role
         FROM files f
         JOIN projects p ON p.id = f.project_id
         LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = ?
         LEFT JOIN file_shares fs ON fs.file_id = f.id AND fs.user_id = ?
        WHERE f.id = ?`,
      userId,
      userId,
      fileId,
    );
  }

  getFileRole(userId: string, fileId: string): Role | null {
    const row = this.fileAccess(userId, fileId);
    if (!row) return null;
    return computeFileRole(row.team_role, row.share_role, row.link_access, row.deleted_at);
  }

  /** 404 when the user is not a member; 403 when their role is too low. */
  requireTeamRole(userId: string, teamId: string, min: Role): Role {
    const role = this.getTeamRole(userId, teamId);
    if (!role) throw notFound('Team');
    if (!atLeast(role, min)) throw forbidden();
    return role;
  }

  /** Returns the live (non-deleted) project. 404 when missing or not a team member; 403 when role too low. */
  requireProjectRole(userId: string, projectId: string, min: Role): { project: ProjectRow; role: Role } {
    const project = this.db.get<ProjectRow>('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL', projectId);
    if (!project) throw notFound('Project');
    const role = this.getTeamRole(userId, project.team_id);
    if (!role) throw notFound('Project');
    if (!atLeast(role, min)) throw forbidden();
    return { project, role };
  }

  /** 404 when the user cannot see the file at all; 403 when they can see it but their role is too low. */
  requireFileRole(userId: string, fileId: string, min: Role): { file: FileAccessRow; role: Role } {
    const file = this.fileAccess(userId, fileId);
    const role = file ? computeFileRole(file.team_role, file.share_role, file.link_access, file.deleted_at) : null;
    if (!file || !role) throw notFound('File');
    if (!atLeast(role, min)) throw forbidden();
    return { file, role };
  }

  /** Whether the user can view at least one file that references the asset. */
  canViewAsset(userId: string, assetId: string): boolean {
    const refs = this.db.all<{ file_id: string }>('SELECT file_id FROM asset_refs WHERE asset_id = ?', assetId);
    return refs.some((r) => this.getFileRole(userId, r.file_id) !== null);
  }
}
