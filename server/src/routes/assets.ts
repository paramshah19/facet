import { createReadStream, existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import type { Asset } from '@facet/shared';
import { currentUser, type AppContext } from '../context';
import { badRequest, HttpError, notFound } from '../errors';
import { sniffImage } from '../images';

export const MAX_ASSET_BYTES = 20 * 1024 * 1024;

const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;

interface AssetRow {
  id: string;
  file_id: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
}

const toAsset = (r: AssetRow): Asset => ({
  id: r.id,
  fileId: r.file_id,
  url: `/api/assets/${r.id}`,
  mime: r.mime,
  width: r.width,
  height: r.height,
  bytes: r.bytes,
});

/** Removes asset bytes from disk (rows are already gone). Missing files are ignored. */
export function deleteAssetFilesFor(ctx: AppContext, assetIds: string[]): void {
  for (const id of assetIds) {
    if (!ASSET_ID.test(id)) continue;
    try {
      unlinkSync(join(ctx.assetsDir, id));
    } catch {
      /* already gone */
    }
  }
}

export function registerAssetRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, perms } = ctx;

  app.post<{ Params: { fileId: string } }>(
    '/api/files/:fileId/assets',
    { config: { multipart: true } },
    async (req) => {
      const user = currentUser(req);
      const { fileId } = req.params;
      perms.requireFileRole(user.id, fileId, 'editor');
      if (!req.isMultipart()) throw new HttpError(415, 'unsupported_media_type', 'Expected multipart/form-data');
      const part = await req.file({ limits: { fileSize: MAX_ASSET_BYTES, files: 1 } });
      if (!part || part.fieldname !== 'file') throw badRequest('Missing multipart field "file"');
      const buf = await part.toBuffer();
      const info = sniffImage(buf);
      if (!info) {
        throw new HttpError(415, 'unsupported_media_type', 'Only PNG, JPEG, GIF, WebP and SVG images are supported');
      }
      const id = nanoid(21);
      const path = join(ctx.assetsDir, id);
      writeFileSync(path, buf);
      try {
        db.tx(() => {
          db.run(
            `INSERT INTO assets (id, file_id, mime, width, height, bytes, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            id,
            fileId,
            info.mime,
            info.width,
            info.height,
            buf.length,
            user.id,
            ctx.now(),
          );
          db.run('INSERT INTO asset_refs (asset_id, file_id) VALUES (?, ?)', id, fileId);
        });
      } catch (err) {
        deleteAssetFilesFor(ctx, [id]);
        throw err;
      }
      return { asset: toAsset(db.get<AssetRow>('SELECT * FROM assets WHERE id = ?', id)!) };
    },
  );

  app.get<{ Params: { assetId: string } }>('/api/assets/:assetId', async (req, reply) => {
    const user = currentUser(req);
    const { assetId } = req.params;
    if (!ASSET_ID.test(assetId)) throw notFound('Asset');
    const row = db.get<AssetRow>('SELECT * FROM assets WHERE id = ?', assetId);
    if (!row || !perms.canViewAsset(user.id, assetId)) throw notFound('Asset');
    const path = join(ctx.assetsDir, assetId);
    if (!existsSync(path)) throw notFound('Asset');
    reply
      .type(row.mime)
      .header('content-length', String(row.bytes))
      .header('cache-control', 'private, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff');
    if (row.mime === 'image/svg+xml') {
      reply.header('content-security-policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    }
    return reply.send(createReadStream(path));
  });
}
