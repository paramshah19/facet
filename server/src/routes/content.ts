import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { currentUser, type AppContext } from '../context';
import { badRequest, HttpError, notFound } from '../errors';
import { isPng } from '../images';
import { collabServerFor } from '../collab';
import { ContentStore } from '../content';

export const MAX_CONTENT_BYTES = 50 * 1024 * 1024;
export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

const CreateVersionBody = z.object({ label: z.string().trim().min(1).max(200) });

function requireType(req: FastifyRequest, mime: string): Uint8Array {
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type !== mime) throw new HttpError(415, 'unsupported_media_type', `Expected content-type ${mime}`);
  if (!(req.body instanceof Uint8Array)) throw badRequest('Body is required');
  return req.body;
}

export function registerContentRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, perms, content } = ctx;
  // Live edits can sit in the realtime room's save debounce for up to 2 s; persist them before
  // snapshotting or restoring so a version never misses the newest changes.
  const flushLiveEdits = (fileId: string) => collabServerFor(app.facet.collab)?.flushFile(fileId);

  app.get<{ Params: { fileId: string } }>('/api/files/:fileId/content', async (req, reply) => {
    const user = currentUser(req);
    perms.requireFileRole(user.id, req.params.fileId, 'viewer');
    const state = content.load(req.params.fileId);
    if (!state) throw notFound('File content');
    return reply.type('application/octet-stream').header('cache-control', 'no-store').send(Buffer.from(state));
  });

  app.put<{ Params: { fileId: string } }>(
    '/api/files/:fileId/content',
    { bodyLimit: MAX_CONTENT_BYTES },
    async (req) => {
      const user = currentUser(req);
      perms.requireFileRole(user.id, req.params.fileId, 'editor');
      const body = requireType(req, 'application/octet-stream');
      const { updatedAt } = content.saveUpdate(req.params.fileId, body, user.id);
      return { ok: true, updatedAt };
    },
  );

  // Same as PUT content, but anyone who has the file open sees the change immediately (used by the Claude connection).
  app.put<{ Params: { fileId: string } }>(
    '/api/files/:fileId/content/live',
    { bodyLimit: MAX_CONTENT_BYTES },
    async (req) => {
      const user = currentUser(req);
      perms.requireFileRole(user.id, req.params.fileId, 'editor');
      const body = requireType(req, 'application/octet-stream');
      ContentStore.validateUpdate(body);
      const server = collabServerFor(app.facet.collab);
      if (!server?.applyExternal(req.params.fileId, body, user.id)) {
        content.saveUpdate(req.params.fileId, body, user.id);
      }
      return { ok: true, updatedAt: ctx.now() };
    },
  );

  app.put<{ Params: { fileId: string } }>(
    '/api/files/:fileId/thumbnail',
    { bodyLimit: MAX_THUMBNAIL_BYTES },
    async (req, reply) => {
      const user = currentUser(req);
      const { fileId } = req.params;
      perms.requireFileRole(user.id, fileId, 'editor');
      const body = requireType(req, 'image/png');
      if (!isPng(body)) throw new HttpError(415, 'unsupported_media_type', 'Thumbnail must be a PNG image');
      const t = ctx.now();
      db.tx(() => {
        db.run(
          `INSERT INTO thumbnails (file_id, updated_at, png) VALUES (?, ?, ?)
           ON CONFLICT(file_id) DO UPDATE SET updated_at = excluded.updated_at, png = excluded.png`,
          fileId,
          t,
          body,
        );
        db.run('UPDATE files SET thumbnail_updated_at = ? WHERE id = ?', t, fileId);
      });
      return reply.status(204).send();
    },
  );

  app.get<{ Params: { fileId: string } }>('/api/files/:fileId/thumbnail', async (req, reply) => {
    const user = currentUser(req);
    perms.requireFileRole(user.id, req.params.fileId, 'viewer');
    const row = db.get<{ png: Uint8Array }>('SELECT png FROM thumbnails WHERE file_id = ?', req.params.fileId);
    if (!row) throw notFound('Thumbnail');
    return reply.type('image/png').header('cache-control', 'private, no-cache').send(Buffer.from(row.png));
  });

  // ---- versions ----

  app.get<{ Params: { fileId: string } }>('/api/files/:fileId/versions', async (req) => {
    const user = currentUser(req);
    perms.requireFileRole(user.id, req.params.fileId, 'viewer');
    return { versions: content.listVersions(req.params.fileId) };
  });

  app.post<{ Params: { fileId: string } }>('/api/files/:fileId/versions', async (req) => {
    const user = currentUser(req);
    perms.requireFileRole(user.id, req.params.fileId, 'editor');
    const body = CreateVersionBody.parse(req.body);
    flushLiveEdits(req.params.fileId);
    return { version: content.createVersion(req.params.fileId, body.label, 'named', user.id) };
  });

  app.get<{ Params: { fileId: string; versionId: string } }>(
    '/api/files/:fileId/versions/:versionId/content',
    async (req, reply) => {
      const user = currentUser(req);
      perms.requireFileRole(user.id, req.params.fileId, 'viewer');
      const state = content.loadVersion(req.params.fileId, req.params.versionId);
      if (!state) throw notFound('Version');
      return reply
        .type('application/octet-stream')
        .header('cache-control', 'private, max-age=31536000, immutable')
        .send(Buffer.from(state));
    },
  );

  app.post<{ Params: { fileId: string; versionId: string } }>(
    '/api/files/:fileId/versions/:versionId/restore',
    async (req) => {
      const user = currentUser(req);
      perms.requireFileRole(user.id, req.params.fileId, 'editor');
      flushLiveEdits(req.params.fileId);
      content.restore(req.params.fileId, req.params.versionId, user.id);
      return { ok: true };
    },
  );
}
