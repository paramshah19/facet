import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { FileKind, FileMeta, FileShare, LinkAccess, Role } from '@facet/shared';
import { ContentStore } from '../content';
import { currentUser, type AppContext } from '../context';
import { conflict, HttpError, notFound, forbidden } from '../errors';
import { atLeast, computeFileRole } from '../permissions';
import { deleteAssetFilesFor } from './assets';
import { collectOrphanAssets } from './teams';

const flag = z
  .enum(['1', '0', 'true', 'false'])
  .optional()
  .transform((v) => v === '1' || v === 'true');

const FileQuery = z.object({
  projectId: z.string().max(64).optional(),
  teamId: z.string().max(64).optional(),
  q: z.string().max(200).optional(),
  starred: flag,
  recent: flag,
  trash: flag,
  sharedWithMe: flag,
  sort: z.enum(['updated', 'name', 'created']).optional(),
});

const fileName = z.string().trim().min(1).max(200);
const CreateFileBody = z.object({
  projectId: z.string().min(1).max(64),
  name: fileName.optional(),
  kind: z.enum(['design', 'board']).default('board'),
});
const UpdateFileBody = z.object({
  name: fileName.optional(),
  projectId: z.string().min(1).max(64).optional(),
  starred: z.boolean().optional(),
  linkAccess: z.enum(['none', 'view', 'edit']).optional(),
});
const DeleteQuery = z.object({ permanent: flag });
const ShareBody = z.object({ email: z.string().trim().toLowerCase().max(254), role: z.enum(['editor', 'viewer']) });

interface FileListRow {
  id: string;
  kind: FileKind;
  project_id: string;
  team_id: string;
  name: string;
  owner_id: string;
  link_access: LinkAccess;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  thumbnail_updated_at: number | null;
  team_role: Role | null;
  share_role: Role | null;
  starred: number;
  last_opened_at: number | null;
}

const FILE_SELECT = `
  SELECT f.id, f.kind, f.project_id, p.team_id, f.name, f.owner_id, f.link_access, f.created_at, f.updated_at, f.deleted_at,
         f.thumbnail_updated_at, tm.role AS team_role, fs.role AS share_role,
         COALESCE(us.starred, 0) AS starred, us.last_opened_at
    FROM files f
    JOIN projects p ON p.id = f.project_id
    LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = ?
    LEFT JOIN file_shares fs ON fs.file_id = f.id AND fs.user_id = ?
    LEFT JOIN file_user_state us ON us.file_id = f.id AND us.user_id = ?`;

function toFileMeta(r: FileListRow): FileMeta | null {
  const role = computeFileRole(r.team_role, r.share_role, r.link_access, r.deleted_at);
  if (!role) return null;
  return {
    id: r.id,
    kind: r.kind,
    projectId: r.project_id,
    teamId: r.team_id,
    name: r.name,
    ownerId: r.owner_id,
    role,
    linkAccess: r.link_access,
    starred: !!r.starred,
    thumbnailUrl: r.thumbnail_updated_at
      ? `/api/files/${encodeURIComponent(r.id)}/thumbnail?v=${r.thumbnail_updated_at}`
      : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastOpenedAt: r.last_opened_at,
    deletedAt: r.deleted_at,
  };
}

export function getFileMeta(ctx: AppContext, userId: string, fileId: string): FileMeta {
  const row = ctx.db.get<FileListRow>(`${FILE_SELECT} WHERE f.id = ?`, userId, userId, userId, fileId);
  const meta = row ? toFileMeta(row) : null;
  if (!meta) throw notFound('File');
  return meta;
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function registerFileRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, perms } = ctx;

  const setUserState = (fileId: string, userId: string, patch: { starred?: boolean; openedAt?: number }) => {
    db.run(
      `INSERT INTO file_user_state (file_id, user_id, starred, last_opened_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(file_id, user_id) DO UPDATE SET
         starred = COALESCE(?, starred),
         last_opened_at = COALESCE(?, last_opened_at)`,
      fileId,
      userId,
      patch.starred ? 1 : 0,
      patch.openedAt ?? null,
      patch.starred === undefined ? null : patch.starred ? 1 : 0,
      patch.openedAt ?? null,
    );
  };

  const draftsProjectOf = (userId: string): string => {
    const row = db.get<{ id: string }>(
      `SELECT p.id FROM projects p JOIN teams t ON t.id = p.team_id JOIN team_members m ON m.team_id = t.id
        WHERE m.user_id = ? AND t.personal = 1 AND p.is_drafts = 1 AND m.role = 'owner'
        ORDER BY p.created_at LIMIT 1`,
      userId,
    );
    if (!row) throw new HttpError(500, 'internal_error', 'Drafts project missing');
    return row.id;
  };

  app.get('/api/files', async (req) => {
    const user = currentUser(req);
    const q = FileQuery.parse(req.query);
    const where: string[] = [];
    const params: (string | number)[] = [user.id, user.id, user.id];
    if (q.trash) {
      where.push(`f.deleted_at IS NOT NULL AND (tm.role IN ('owner', 'editor') OR fs.role = 'editor')`);
    } else {
      where.push('f.deleted_at IS NULL');
      where.push(
        `(tm.role IS NOT NULL OR fs.role IS NOT NULL OR (f.link_access != 'none' AND us.last_opened_at IS NOT NULL))`,
      );
    }
    if (q.projectId) {
      where.push('f.project_id = ?');
      params.push(q.projectId);
    }
    if (q.teamId) {
      where.push('p.team_id = ?');
      params.push(q.teamId);
    }
    if (q.q?.trim()) {
      where.push(`f.name LIKE ? ESCAPE '\\'`);
      params.push(`%${escapeLike(q.q.trim())}%`);
    }
    if (q.starred) where.push('us.starred = 1');
    if (q.recent) where.push('us.last_opened_at IS NOT NULL');
    if (q.sharedWithMe) where.push('tm.role IS NULL');

    let order: string;
    if (q.sort === 'name') order = 'f.name COLLATE NOCASE ASC, f.created_at DESC';
    else if (q.sort === 'created') order = 'f.created_at DESC';
    else if (q.sort === 'updated') order = 'f.updated_at DESC';
    else if (q.recent) order = 'us.last_opened_at DESC';
    else if (q.trash) order = 'f.deleted_at DESC';
    else order = 'f.updated_at DESC';

    const sql = `${FILE_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order}, f.id${q.recent ? ' LIMIT 50' : ''}`;
    const files = db
      .all<FileListRow>(sql, ...params)
      .map(toFileMeta)
      .filter((f): f is FileMeta => f !== null);
    return { files };
  });

  app.post('/api/files', async (req) => {
    const user = currentUser(req);
    const body = CreateFileBody.parse(req.body);
    perms.requireProjectRole(user.id, body.projectId, 'editor');
    const id = nanoid(16);
    const t = ctx.now();
    db.tx(() => {
      db.run(
        'INSERT INTO files (id, kind, project_id, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id,
        body.kind,
        body.projectId,
        body.name ?? 'Untitled',
        user.id,
        t,
        t,
      );
      ctx.content.init(id, ContentStore.initialState());
      db.run('UPDATE projects SET updated_at = ? WHERE id = ?', t, body.projectId);
    });
    return { file: getFileMeta(ctx, user.id, id) };
  });

  app.get<{ Params: { fileId: string } }>('/api/files/:fileId', async (req) => {
    const user = currentUser(req);
    perms.requireFileRole(user.id, req.params.fileId, 'viewer');
    setUserState(req.params.fileId, user.id, { openedAt: ctx.now() });
    return { file: getFileMeta(ctx, user.id, req.params.fileId) };
  });

  app.patch<{ Params: { fileId: string } }>('/api/files/:fileId', async (req) => {
    const user = currentUser(req);
    const { fileId } = req.params;
    const body = UpdateFileBody.parse(req.body);
    const { file, role } = perms.requireFileRole(user.id, fileId, 'viewer');
    const editsFile = body.name !== undefined || body.projectId !== undefined || body.linkAccess !== undefined;
    if (editsFile && !atLeast(role, 'editor')) throw forbidden();
    if (editsFile && file.deleted_at) throw conflict('in_trash', 'Restore the file first');
    if (body.projectId !== undefined && body.projectId !== file.project_id) {
      // Moving takes the file out of its team: needing edit rights on the file (e.g. via a direct share) is not
      // enough, the user must also be an editor of the team it currently belongs to.
      if (!atLeast(perms.getTeamRole(user.id, file.team_id), 'editor')) throw forbidden();
      perms.requireProjectRole(user.id, body.projectId, 'editor');
    }
    const t = ctx.now();
    db.tx(() => {
      if (body.name !== undefined) db.run('UPDATE files SET name = ?, updated_at = ? WHERE id = ?', body.name, t, fileId);
      if (body.projectId !== undefined) db.run('UPDATE files SET project_id = ? WHERE id = ?', body.projectId, fileId);
      if (body.linkAccess !== undefined) db.run('UPDATE files SET link_access = ? WHERE id = ?', body.linkAccess, fileId);
      if (body.starred !== undefined) setUserState(fileId, user.id, { starred: body.starred });
    });
    return { file: getFileMeta(ctx, user.id, fileId) };
  });

  app.delete<{ Params: { fileId: string } }>('/api/files/:fileId', async (req, reply) => {
    const user = currentUser(req);
    const { fileId } = req.params;
    const { permanent } = DeleteQuery.parse(req.query);
    const { file } = perms.requireFileRole(user.id, fileId, 'editor');
    if (permanent) {
      if (!file.deleted_at) throw conflict('not_in_trash', 'Move the file to trash before deleting it permanently');
      const orphans = db.tx(() => {
        const o = collectOrphanAssets(ctx, [fileId]);
        db.run('DELETE FROM files WHERE id = ?', fileId);
        return o;
      });
      deleteAssetFilesFor(ctx, orphans);
    } else if (!file.deleted_at) {
      db.run('UPDATE files SET deleted_at = ? WHERE id = ?', ctx.now(), fileId);
    }
    return reply.status(204).send();
  });

  app.post<{ Params: { fileId: string } }>('/api/files/:fileId/restore', async (req) => {
    const user = currentUser(req);
    const { fileId } = req.params;
    const { file } = perms.requireFileRole(user.id, fileId, 'editor');
    db.tx(() => {
      db.run('UPDATE files SET deleted_at = NULL WHERE id = ?', fileId);
      // a file trashed together with its project brings the project back
      db.run('UPDATE projects SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL', file.project_id);
    });
    return { file: getFileMeta(ctx, user.id, fileId) };
  });

  app.post<{ Params: { fileId: string } }>('/api/files/:fileId/duplicate', async (req) => {
    const user = currentUser(req);
    const { fileId } = req.params;
    const { file } = perms.requireFileRole(user.id, fileId, 'viewer');
    if (file.deleted_at) throw conflict('in_trash', 'Restore the file first');
    // Same project when the user can edit it; otherwise (e.g. a viewer of a shared file) into their Drafts.
    const projectId = atLeast(perms.getTeamRole(user.id, file.team_id), 'editor')
      ? file.project_id
      : draftsProjectOf(user.id);
    const id = nanoid(16);
    const t = ctx.now();
    db.tx(() => {
      db.run(
        'INSERT INTO files (id, kind, project_id, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id,
        file.kind,
        projectId,
        `${file.name} (copy)`.slice(0, 200),
        user.id,
        t,
        t,
      );
      ctx.content.init(id, ctx.content.load(fileId) ?? ContentStore.initialState());
      db.run('INSERT INTO asset_refs (asset_id, file_id) SELECT asset_id, ? FROM asset_refs WHERE file_id = ?', id, fileId);
      const thumb = db.get<{ png: Uint8Array }>('SELECT png FROM thumbnails WHERE file_id = ?', fileId);
      if (thumb) {
        db.run('INSERT INTO thumbnails (file_id, updated_at, png) VALUES (?, ?, ?)', id, t, thumb.png);
        db.run('UPDATE files SET thumbnail_updated_at = ? WHERE id = ?', t, id);
      }
    });
    return { file: getFileMeta(ctx, user.id, id) };
  });

  // ---- sharing ----

  const listShares = (fileId: string): FileShare[] =>
    db
      .all<{ user_id: string; email: string; name: string; role: 'editor' | 'viewer' }>(
        `SELECT s.user_id, u.email, u.name, s.role FROM file_shares s JOIN users u ON u.id = s.user_id
          WHERE s.file_id = ? ORDER BY u.name COLLATE NOCASE`,
        fileId,
      )
      .map((r) => ({ userId: r.user_id, email: r.email, name: r.name, role: r.role }));

  app.get<{ Params: { fileId: string } }>('/api/files/:fileId/shares', async (req) => {
    const user = currentUser(req);
    const { file } = perms.requireFileRole(user.id, req.params.fileId, 'viewer');
    return { shares: listShares(file.id), linkAccess: file.link_access };
  });

  app.post<{ Params: { fileId: string } }>('/api/files/:fileId/shares', async (req) => {
    const user = currentUser(req);
    const { fileId } = req.params;
    perms.requireFileRole(user.id, fileId, 'editor');
    const body = ShareBody.parse(req.body);
    const target = db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', body.email);
    if (!target) throw new HttpError(404, 'user_not_found', 'No account with that email');
    db.run(
      `INSERT INTO file_shares (file_id, user_id, role, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(file_id, user_id) DO UPDATE SET role = excluded.role`,
      fileId,
      target.id,
      body.role,
      ctx.now(),
    );
    return { share: listShares(fileId).find((s) => s.userId === target.id)! };
  });

  app.delete<{ Params: { fileId: string; userId: string } }>('/api/files/:fileId/shares/:userId', async (req, reply) => {
    const user = currentUser(req);
    const { fileId, userId } = req.params;
    // editors manage shares; anyone may remove their own share
    perms.requireFileRole(user.id, fileId, userId === user.id ? 'viewer' : 'editor');
    db.run('DELETE FROM file_shares WHERE file_id = ? AND user_id = ?', fileId, userId);
    return reply.status(204).send();
  });
}
