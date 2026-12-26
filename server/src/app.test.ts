import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from './db';
import { signup, startTestServer, type TestServer } from './test-utils';

let s: TestServer | null = null;
afterEach(async () => {
  await s?.close();
  s = null;
});

describe('app', () => {
  it('sets security headers and a request id on every response', async () => {
    s = await startTestServer();
    const res = await s.app.inject({ method: 'GET', url: '/api/health', headers: { 'x-request-id': 'abc-123' } });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('same-origin');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBe('abc-123');
    const err = await s.app.inject({ method: 'GET', url: '/api/teams' });
    expect(err.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('requires application/json for JSON mutations (blocks cross-site form posts)', async () => {
    s = await startTestServer();
    const form = await s.app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'email=a@b.co&name=x&password=password1',
    });
    expect(form.statusCode).toBe(415);
    expect(form.json().error.code).toBe('unsupported_media_type');
    const a = await signup(s.app, 'A');
    const plain = await s.app.inject({
      method: 'POST',
      url: '/api/teams',
      headers: { cookie: a.cookie!, 'content-type': 'text/plain' },
      payload: '{"name":"x"}',
    });
    expect(plain.statusCode).toBe(415);
    const none = await s.app.inject({ method: 'PATCH', url: '/api/auth/me', headers: { cookie: a.cookie! } });
    expect(none.statusCode).toBe(415);
    const malformed = await s.app.inject({
      method: 'POST',
      url: '/api/teams',
      headers: { cookie: a.cookie!, 'content-type': 'application/json' },
      payload: '{nope',
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error.code).toBe('invalid_request');
  });

  it('unknown API routes return JSON 404', async () => {
    s = await startTestServer();
    const a = await signup(s.app, 'A');
    const res = await a.get('/api/nope');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'not_found', message: expect.any(String) } });
  });

  it('serves web/dist with SPA fallback for non-API GETs', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'facet-dist-'));
    try {
      writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Facet</title>');
      mkdirSync(join(dist, 'assets'));
      writeFileSync(join(dist, 'assets', 'app-123.js'), 'console.log(1)');
      s = await startTestServer({ webDist: dist });
      const root = await s.app.inject({ method: 'GET', url: '/' });
      expect(root.statusCode).toBe(200);
      expect(root.body).toContain('<title>Facet</title>');
      const deep = await s.app.inject({ method: 'GET', url: '/file/abc123?x=1' });
      expect(deep.statusCode).toBe(200);
      expect(deep.headers['content-type']).toMatch(/text\/html/);
      expect(deep.body).toContain('<title>Facet</title>');
      const js = await s.app.inject({ method: 'GET', url: '/assets/app-123.js' });
      expect(js.statusCode).toBe(200);
      expect(js.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      const missingAsset = await s.app.inject({ method: 'GET', url: '/assets/missing.js' });
      expect(missingAsset.statusCode).toBe(404);
      const api = await s.app.inject({ method: 'GET', url: '/api/health' });
      expect(api.json()).toEqual({ ok: true });
      const apiMissing = await s.app.inject({ method: 'GET', url: '/api/missing' });
      expect(apiMissing.statusCode).toBe(401);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('migrations run once and the database uses WAL + foreign keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'facet-db-'));
    try {
      const db1 = new Db(dir);
      expect(db1.get<{ journal_mode: string }>('PRAGMA journal_mode')!.journal_mode).toBe('wal');
      expect(db1.get<{ foreign_keys: number }>('PRAGMA foreign_keys')!.foreign_keys).toBe(1);
      const n = db1.all('SELECT * FROM migrations').length;
      db1.close();
      const db2 = new Db(dir);
      expect(db2.all('SELECT * FROM migrations')).toHaveLength(n);
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
