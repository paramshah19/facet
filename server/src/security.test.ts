// Security regression tests: authorization on every route, strict CSP, headers, traversal, rate and size limits.
// Written during the QA/hardening pass; each block names the property it protects.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { Asset, FileMeta, Version } from '@facet/shared';
import { isOriginAllowed } from './collab';
import { pngBytes, signup, startTestServer, type Client, type TestServer } from './test-utils';
import { spaCsp } from './app';

type Who = Client & { user: { id: string; email: string } };

describe('authorization: a user with no access gets 403/404 on every route', () => {
  let s: TestServer;
  let victim: Who;
  let stranger: Who;
  let viewer: Who;
  let teamId: string;
  let projectId: string;
  let file: FileMeta;
  let versionId: string;
  let asset: Asset;

  beforeAll(async () => {
    s = await startTestServer();
    victim = await signup(s.app, 'Victim');
    stranger = await signup(s.app, 'Stranger');
    viewer = await signup(s.app, 'Viewer');
    const team = await victim.createTeam('Secret team');
    teamId = team.id;
    projectId = (await victim.createProject(team.id, 'Secret project')).id;
    file = await victim.createFile(projectId, 'Secret file');
    versionId = (await victim.json<{ version: Version }>(victim.post(`/api/files/${file.id}/versions`, { label: 'v1' }))).version.id;
    asset = (await victim.json<{ asset: Asset }>(victim.upload(`/api/files/${file.id}/assets`, pngBytes(4, 4)))).asset;
    await victim.post(`/api/files/${file.id}/shares`, { email: viewer.user.email, role: 'viewer' });
  });
  afterAll(async () => {
    await s.close();
  });

  const update = () => {
    const d = new Y.Doc();
    d.getMap('nodes').set('x', 1);
    return Y.encodeStateAsUpdate(d);
  };

  type Req = [string, (c: Client) => Promise<{ statusCode: number; body: string }>];
  const requests = (): Req[] => [
    ['GET file', (c) => c.get(`/api/files/${file.id}`)],
    ['PATCH file name', (c) => c.patch(`/api/files/${file.id}`, { name: 'pwned' })],
    ['PATCH file linkAccess', (c) => c.patch(`/api/files/${file.id}`, { linkAccess: 'edit' })],
    ['PATCH file move', (c) => c.patch(`/api/files/${file.id}`, { projectId })],
    ['DELETE file', (c) => c.del(`/api/files/${file.id}`)],
    ['DELETE file permanent', (c) => c.del(`/api/files/${file.id}?permanent=1`)],
    ['restore file', (c) => c.post(`/api/files/${file.id}/restore`)],
    ['duplicate file', (c) => c.post(`/api/files/${file.id}/duplicate`)],
    ['GET content', (c) => c.get(`/api/files/${file.id}/content`)],
    ['PUT content', (c) => c.put(`/api/files/${file.id}/content`, update())],
    ['PUT thumbnail', (c) => c.put(`/api/files/${file.id}/thumbnail`, pngBytes(2, 2), 'image/png')],
    ['GET thumbnail', (c) => c.get(`/api/files/${file.id}/thumbnail`)],
    ['GET versions', (c) => c.get(`/api/files/${file.id}/versions`)],
    ['POST version', (c) => c.post(`/api/files/${file.id}/versions`, { label: 'x' })],
    ['GET version content', (c) => c.get(`/api/files/${file.id}/versions/${versionId}/content`)],
    ['restore version', (c) => c.post(`/api/files/${file.id}/versions/${versionId}/restore`)],
    ['GET shares', (c) => c.get(`/api/files/${file.id}/shares`)],
    ['POST share', (c) => c.post(`/api/files/${file.id}/shares`, { email: 'x@example.com', role: 'editor' })],
    ['DELETE share', (c) => c.del(`/api/files/${file.id}/shares/${victim.user.id}`)],
    ['upload asset', (c) => c.upload(`/api/files/${file.id}/assets`, pngBytes(2, 2))],
    ['GET asset', (c) => c.get(asset.url)],
    ['sync flush', (c) => c.post(`/api/files/${file.id}/sync/flush`)],
    ['GET team projects', (c) => c.get(`/api/teams/${teamId}/projects`)],
    ['GET team members', (c) => c.get(`/api/teams/${teamId}/members`)],
    ['PATCH team', (c) => c.patch(`/api/teams/${teamId}`, { name: 'pwned' })],
    ['DELETE team', (c) => c.del(`/api/teams/${teamId}`)],
    ['POST team member', (c) => c.post(`/api/teams/${teamId}/members`, { email: stranger.user.email, role: 'owner' })],
    ['PATCH team member', (c) => c.patch(`/api/teams/${teamId}/members/${victim.user.id}`, { role: 'viewer' })],
    ['DELETE team member', (c) => c.del(`/api/teams/${teamId}/members/${victim.user.id}`)],
    ['POST project into team', (c) => c.post('/api/projects', { teamId, name: 'evil' })],
    ['PATCH project', (c) => c.patch(`/api/projects/${projectId}`, { name: 'pwned' })],
    ['DELETE project', (c) => c.del(`/api/projects/${projectId}`)],
    ['POST file into project', (c) => c.post('/api/files', { projectId, name: 'evil' })],
  ];

  it('a stranger is refused everywhere and learns nothing', async () => {
    for (const [name, call] of requests()) {
      const res = await call(stranger);
      expect([403, 404], `${name}: ${res.body.slice(0, 120)}`).toContain(res.statusCode);
      expect(res.body, name).not.toContain('Secret');
    }
    // nothing changed
    const f = await victim.json<{ file: FileMeta }>(victim.get(`/api/files/${file.id}`));
    expect(f.file.name).toBe('Secret file');
    expect(f.file.linkAccess).toBe('none');
    expect(f.file.deletedAt).toBeNull();
  });

  it('an unauthenticated client is refused everywhere (401)', async () => {
    const none = new (stranger.constructor as new (app: typeof s.app, cookie: string | null) => Client)(s.app, null);
    for (const [name, call] of requests()) {
      const res = await call(none);
      expect(res.statusCode, name).toBe(401);
    }
    expect((await none.get('/api/teams')).statusCode).toBe(401);
    expect((await none.get('/api/files')).statusCode).toBe(401);
  });

  it('a file viewer can read but not write, share, version or upload', async () => {
    const reads = ['GET file', 'GET content', 'GET versions', 'GET version content', 'GET shares', 'GET asset'];
    const writes = [
      'PATCH file name', 'PATCH file linkAccess', 'PATCH file move', 'DELETE file', 'DELETE file permanent', 'PUT content',
      'PUT thumbnail', 'POST version', 'restore version', 'POST share', 'DELETE share', 'upload asset', 'restore file',
    ];
    const byName = new Map(requests());
    for (const n of reads) expect((await byName.get(n)!(viewer)).statusCode, n).toBe(200);
    for (const n of writes) expect([403, 404], n).toContain((await byName.get(n)!(viewer)).statusCode);
    // the viewer sees nothing of the team itself
    for (const n of ['GET team projects', 'GET team members', 'PATCH team', 'POST project into team', 'POST file into project'])
      expect([403, 404], n).toContain((await byName.get(n)!(viewer)).statusCode);
  });

  it('versions and assets are scoped to their own file', async () => {
    const other = await victim.createFile(projectId, 'Other file');
    // version of file A requested under file B
    expect((await victim.get(`/api/files/${other.id}/versions/${versionId}/content`)).statusCode).toBe(404);
    expect((await victim.post(`/api/files/${other.id}/versions/${versionId}/restore`)).statusCode).toBe(404);
    // asset of file A is not reachable by someone who only sees file B
    const bOnly = await signup(s.app, 'BOnly');
    await victim.post(`/api/files/${other.id}/shares`, { email: bOnly.user.email, role: 'viewer' });
    expect((await bOnly.get(asset.url)).statusCode).toBe(404);
    expect((await bOnly.get(`/api/files/${file.id}/versions/${versionId}/content`)).statusCode).toBe(404);
  });

  it('a direct-share editor cannot take a file out of the owner team, nor move files into foreign projects', async () => {
    const editor = await signup(s.app, 'ShareEditor');
    await victim.post(`/api/files/${file.id}/shares`, { email: editor.user.email, role: 'editor' });
    const mine = await editor.drafts();
    // direct-share editor may edit the file but not take it out of the owner's team
    const res = await editor.patch(`/api/files/${file.id}`, { projectId: mine.id });
    expect(res.statusCode).toBe(403);
    expect((await victim.json<{ file: FileMeta }>(victim.get(`/api/files/${file.id}`))).file.projectId).toBe(projectId);
    // and cannot move their own file into the victim's project
    const own = await editor.createFile(mine.id, 'mine');
    expect([403, 404]).toContain((await editor.patch(`/api/files/${own.id}`, { projectId })).statusCode);
  });
});

describe('transport and headers', () => {
  let dist: string;
  let s: TestServer | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
    if (dist) rmSync(dist, { recursive: true, force: true });
  });

  function makeDist() {
    dist = mkdtempSync(join(tmpdir(), 'facet-secdist-'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Facet</title>');
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)');
    // a sibling secret that must stay unreachable
    writeFileSync(join(dist, '..', `${dist.split(/[\\/]/).pop()}-secret.txt`), 'TOP SECRET');
    return dist;
  }

  it('serves the SPA with a strict CSP (no inline script, no eval, no foreign hosts)', async () => {
    s = await startTestServer({ webDist: makeDist() });
    for (const url of ['/', '/file/abc', '/proto/xyz?frame=1']) {
      const res = await s.app.inject({ method: 'GET', url, headers: { host: 'facet.example.com' } });
      expect(res.statusCode, url).toBe(200);
      const csp = String(res.headers['content-security-policy']);
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toMatch(/script-src[^;]*('unsafe-inline'|'unsafe-eval'|\*|https?:)/);
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'self'");
      expect(csp).toContain("base-uri 'self'");
      expect(csp).toContain('wss://facet.example.com');
    }
    // API responses are not HTML: no CSP needed, but they keep nosniff
    const api = await s.app.inject({ method: 'GET', url: '/api/health' });
    expect(api.headers['content-security-policy']).toBeUndefined();
    expect(api.headers['x-content-type-options']).toBe('nosniff');
    expect(api.headers['permissions-policy']).toContain('camera=()');
    rmSync(join(dist, '..', `${dist.split(/[\\/]/).pop()}-secret.txt`), { force: true });
  });

  it('spaCsp ignores a malformed Host header', () => {
    expect(spaCsp('evil.com; script-src *')).not.toContain('evil.com');
    expect(spaCsp(undefined)).toContain("connect-src 'self'");
  });

  it('static file serving cannot be escaped with path traversal', async () => {
    s = await startTestServer({ webDist: makeDist() });
    const secret = `${dist.split(/[\\/]/).pop()}-secret.txt`;
    const attempts = [
      `/../${secret}`,
      `/..%2f${secret}`,
      `/%2e%2e/${secret}`,
      `/%2e%2e%2f${secret}`,
      `/assets/../../${secret}`,
      `/assets/..%2f..%2f${secret}`,
      `/..\\${secret}`,
      `/%5c..%5c${secret}`,
      `/assets/%2e%2e/%2e%2e/${secret}`,
    ];
    for (const url of attempts) {
      const res = await s.app.inject({ method: 'GET', url });
      expect(res.body, url).not.toContain('TOP SECRET');
    }
    rmSync(join(dist, '..', secret), { force: true });
  });

  it('HSTS is only sent when secure cookies (HTTPS) are configured', async () => {
    s = await startTestServer();
    expect((await s.app.inject({ method: 'GET', url: '/api/health' })).headers['strict-transport-security']).toBeUndefined();
    await s.close();
    s = await startTestServer({ secureCookies: true });
    expect((await s.app.inject({ method: 'GET', url: '/api/health' })).headers['strict-transport-security']).toMatch(/max-age=\d+/);
  });

  it('session cookie: HttpOnly, SameSite=Lax, Path=/, bounded lifetime, long random token', async () => {
    s = await startTestServer();
    const res = await s.app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'c@example.com', name: 'C', password: 'password1' }),
    });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/facet_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=\d+/);
    expect(cookie).not.toMatch(/Domain=/i);
    expect(cookie.split(';')[0].split('=')[1].length).toBeGreaterThanOrEqual(40);
  });

  it('WebSocket origins: same-origin and header-less clients pass, foreign origins do not', () => {
    expect(isOriginAllowed(undefined, 'localhost:3001', '')).toBe(true);
    expect(isOriginAllowed('http://localhost:3001', 'localhost:3001', '')).toBe(true);
    expect(isOriginAllowed('http://localhost:5601', 'localhost:3601', '')).toBe(false);
    expect(isOriginAllowed('https://evil.example', 'facet.example.com', '')).toBe(false);
    expect(isOriginAllowed('null', 'facet.example.com', '')).toBe(false);
    expect(isOriginAllowed('https://app.example', 'facet.internal:3001', 'https://app.example')).toBe(true);
  });
});

describe('rate limits and size limits', () => {
  let s: TestServer;
  afterEach(async () => {
    await s?.close();
  });

  it('limits login per IP across different emails (credential stuffing)', async () => {
    s = await startTestServer({ rateLimit: { max: 3, windowMs: 60_000 }, authIpRateLimit: { max: 8, windowMs: 60_000 } });
    const login = (email: string) =>
      s.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ email, password: 'nope-nope' }),
      });
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await login(`user${i}@example.com`)).statusCode);
    expect(codes.slice(0, 8).every((c) => c === 401)).toBe(true);
    expect(codes.slice(8)).toEqual([429, 429]);
    // signup has its own per-IP bucket
    const signupRes = await s.app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'new@example.com', name: 'N', password: 'password1' }),
    });
    expect(signupRes.statusCode).toBe(200);
  });

  it('limits state-changing requests per signed-in user, not reads', async () => {
    s = await startTestServer({ writeRateLimit: { max: 5, windowMs: 60_000 } });
    const a = await signup(s.app, 'Writer');
    const b = await signup(s.app, 'Other');
    const results: number[] = [];
    for (let i = 0; i < 8; i++) results.push((await a.post('/api/teams', { name: `t${i}` })).statusCode);
    expect(results.filter((c) => c === 200)).toHaveLength(5);
    expect(results.filter((c) => c === 429)).toHaveLength(3);
    for (let i = 0; i < 20; i++) expect((await a.get('/api/teams')).statusCode).toBe(200);
    expect((await b.post('/api/teams', { name: 'fine' })).statusCode).toBe(200);
  });

  it('rejects oversized JSON bodies (1 MB) and oversized thumbnails (2 MB)', async () => {
    s = await startTestServer();
    const a = await signup(s.app, 'Big');
    expect((await a.post('/api/teams', { name: 'x'.repeat(1_100_000) })).statusCode).toBe(413);
    const f = await a.createFile((await a.drafts()).id, 'f');
    const png = new Uint8Array(2 * 1024 * 1024 + 10);
    png.set(pngBytes(2, 2));
    expect((await a.put(`/api/files/${f.id}/thumbnail`, png, 'image/png')).statusCode).toBe(413);
  });

  it('rejects garbage Yjs updates without changing the stored document', async () => {
    s = await startTestServer();
    const a = await signup(s.app, 'Garbage');
    const f = await a.createFile((await a.drafts()).id, 'f');
    const before = Buffer.from((await a.get(`/api/files/${f.id}/content`)).rawPayload);
    for (const bad of [new Uint8Array([1, 2, 3, 4, 5, 250, 251]), new Uint8Array(0), new TextEncoder().encode('<script>alert(1)</script>')]) {
      expect((await a.put(`/api/files/${f.id}/content`, bad)).statusCode).toBe(400);
    }
    const after = Buffer.from((await a.get(`/api/files/${f.id}/content`)).rawPayload);
    expect(after.equals(before)).toBe(true);
  });
});
