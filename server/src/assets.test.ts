import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Asset, FileMeta } from '@facet/shared';
import { sniffImage } from './images';
import {
  gifBytes,
  jpegBytes,
  pngBytes,
  signup,
  startTestServer,
  webpVp8Bytes,
  webpVp8lBytes,
  webpVp8xBytes,
  type TestServer,
} from './test-utils';

const svg = (s: string) => new TextEncoder().encode(s);

describe('sniffImage', () => {
  it('detects real types and reads dimensions from headers', () => {
    expect(sniffImage(pngBytes(640, 480))).toEqual({ mime: 'image/png', width: 640, height: 480 });
    expect(sniffImage(jpegBytes(1920, 1080))).toEqual({ mime: 'image/jpeg', width: 1920, height: 1080 });
    expect(sniffImage(gifBytes(32, 16))).toEqual({ mime: 'image/gif', width: 32, height: 16 });
    expect(sniffImage(webpVp8xBytes(3000, 2000))).toEqual({ mime: 'image/webp', width: 3000, height: 2000 });
    expect(sniffImage(webpVp8lBytes(100, 50))).toEqual({ mime: 'image/webp', width: 100, height: 50 });
    expect(sniffImage(webpVp8Bytes(320, 240))).toEqual({ mime: 'image/webp', width: 320, height: 240 });
  });

  it('detects SVG by content and reads width/height or viewBox', () => {
    expect(sniffImage(svg('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="12px"></svg>'))).toEqual({
      mime: 'image/svg+xml',
      width: 24,
      height: 12,
    });
    const withProlog = '﻿<?xml version="1.0"?>\n<!-- logo -->\n<!DOCTYPE svg>\n<svg viewBox="0 0 200 100"><rect/></svg>';
    expect(sniffImage(svg(withProlog))).toEqual({ mime: 'image/svg+xml', width: 200, height: 100 });
    expect(sniffImage(svg('<svg width="50" viewBox="0 0 200 100"/>'))).toEqual({ mime: 'image/svg+xml', width: 50, height: 25 });
    expect(sniffImage(svg('<svg></svg>'))).toEqual({ mime: 'image/svg+xml', width: 300, height: 150 });
  });

  it('rejects non-images', () => {
    expect(sniffImage(svg('<html><svg></svg></html>'))).toBeNull();
    expect(sniffImage(svg('<svgfoo/>'))).toBeNull();
    expect(sniffImage(svg('hello world'))).toBeNull();
    expect(sniffImage(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBeNull(); // %PDF-
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull(); // truncated png
    expect(sniffImage(new Uint8Array())).toBeNull();
  });
});

describe('assets', () => {
  let s: TestServer;
  beforeEach(async () => {
    s = await startTestServer();
  });
  afterEach(async () => {
    await s.close();
  });

  async function upload(c: Awaited<ReturnType<typeof signup>>, fileId: string, data: Uint8Array, name = 'x.png', mime = 'image/png') {
    return c.upload(`/api/files/${fileId}/assets`, data, name, mime);
  }

  it('uploads with the sniffed type (ignoring the claimed one) and serves with safe headers', async () => {
    const a = await signup(s.app, 'A');
    const file = await a.createFile((await a.drafts()).id);
    const bytes = jpegBytes(800, 600);
    const res = await upload(a, file.id, bytes, 'photo.png', 'image/png');
    expect(res.statusCode).toBe(200);
    const asset = res.json().asset as Asset;
    expect(asset).toMatchObject({ fileId: file.id, mime: 'image/jpeg', width: 800, height: 600, bytes: bytes.length });
    expect(asset.url).toBe(`/api/assets/${asset.id}`);
    expect(existsSync(join(s.dataDir, 'assets', asset.id))).toBe(true);

    const get = await a.get(asset.url);
    expect(get.statusCode).toBe(200);
    expect(get.headers['content-type']).toBe('image/jpeg');
    expect(get.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(get.headers['x-content-type-options']).toBe('nosniff');
    expect(get.headers['content-security-policy']).toBeUndefined();
    expect(new Uint8Array(get.rawPayload)).toEqual(bytes);
  });

  it('serves SVG with a sandboxing CSP', async () => {
    const a = await signup(s.app, 'A');
    const file = await a.createFile((await a.drafts()).id);
    const body = svg('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    const res = await upload(a, file.id, body, 'icon.svg', 'image/svg+xml');
    expect(res.statusCode).toBe(200);
    const asset = res.json().asset as Asset;
    expect(asset.mime).toBe('image/svg+xml');
    const get = await a.get(asset.url);
    expect(get.headers['content-type']).toBe('image/svg+xml');
    expect(get.headers['content-security-policy']).toBe("sandbox; default-src 'none'; style-src 'unsafe-inline'");
  });

  it('rejects non-images, missing field, JSON bodies and files over 20 MB', async () => {
    const a = await signup(s.app, 'A');
    const file = await a.createFile((await a.drafts()).id);
    const html = await upload(a, file.id, svg('<html><script>alert(1)</script></html>'), 'evil.png', 'image/png');
    expect(html.statusCode).toBe(415);
    expect(html.json().error.code).toBe('unsupported_media_type');
    const wrongField = await a.upload(`/api/files/${file.id}/assets`, pngBytes(1, 1), 'a.png', 'image/png', 'image');
    expect(wrongField.statusCode).toBe(400);
    const asJson = await a.post(`/api/files/${file.id}/assets`, {});
    expect(asJson.statusCode).toBe(415);
    const big = new Uint8Array(20 * 1024 * 1024 + 1);
    big.set(pngBytes(10, 10));
    const tooBig = await upload(a, file.id, big);
    expect(tooBig.statusCode).toBe(413);
    expect(tooBig.json().error.code).toBe('payload_too_large');
    expect(s.app.facet.db.all('SELECT * FROM assets')).toHaveLength(0);
  });

  it('only users who can view a referencing file can fetch the asset; duplicates keep access', async () => {
    const a = await signup(s.app, 'A');
    const b = await signup(s.app, 'B');
    const file = await a.createFile((await a.drafts()).id);
    const asset = (await upload(a, file.id, pngBytes(5, 5))).json().asset as Asset;
    expect((await b.get(asset.url)).statusCode).toBe(404);
    await a.patch(`/api/files/${file.id}`, { linkAccess: 'view' });
    expect((await b.get(asset.url)).statusCode).toBe(200);
    // B duplicates into their Drafts, then link access is turned off: B still sees images in their copy
    const copy = (await b.json<{ file: FileMeta }>(b.post(`/api/files/${file.id}/duplicate`))).file;
    await a.patch(`/api/files/${file.id}`, { linkAccess: 'none' });
    expect((await b.get(`/api/files/${file.id}`)).statusCode).toBe(404);
    expect((await b.get(asset.url)).statusCode).toBe(200);

    // permanently deleting the original keeps the asset (still referenced by the copy) ...
    await a.del(`/api/files/${file.id}`);
    await a.del(`/api/files/${file.id}?permanent=1`);
    expect(existsSync(join(s.dataDir, 'assets', asset.id))).toBe(true);
    // ... and deleting the last reference removes the bytes
    await b.del(`/api/files/${copy.id}`);
    await b.del(`/api/files/${copy.id}?permanent=1`);
    expect(existsSync(join(s.dataDir, 'assets', asset.id))).toBe(false);
    expect((await b.get(asset.url)).statusCode).toBe(404);
  });

  it('rejects path-like asset ids', async () => {
    const a = await signup(s.app, 'A');
    expect((await a.get('/api/assets/..%2F..%2Ffacet.db')).statusCode).toBe(404);
  });
});
