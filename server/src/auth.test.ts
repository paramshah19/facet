import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './auth';
import { Client, cookieFrom, signup, startTestServer, type TestServer } from './test-utils';

let s: TestServer;
beforeEach(async () => {
  s = await startTestServer();
});
afterEach(async () => {
  await s.close();
});

const json = (s: TestServer, url: string, body: unknown, cookie?: string) =>
  s.app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    payload: JSON.stringify(body),
  });

describe('password hashing', () => {
  it('verifies the right password and rejects others', async () => {
    const hash = await hashPassword('secret-pass');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('secret-pass', hash)).toBe(true);
    expect(await verifyPassword('wrong-pass', hash)).toBe(false);
    expect(await verifyPassword('secret-pass', 'garbage')).toBe(false);
  });
});

describe('auth', () => {
  it('signup sets an httpOnly SameSite=Lax session cookie and creates a personal team with Drafts', async () => {
    const res = await json(s, '/api/auth/signup', { email: 'Ada@Example.com', name: 'Ada', password: 'password1' });
    expect(res.statusCode).toBe(200);
    const user = res.json().user;
    expect(user).toMatchObject({ email: 'ada@example.com', name: 'Ada' });
    expect(user.password_hash).toBeUndefined();
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toMatch(/facet_session=/);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Lax/);
    expect(setCookie).not.toMatch(/Secure/);

    const c = new Client(s.app, cookieFrom(res));
    const teams = await c.teams();
    expect(teams).toHaveLength(1);
    expect(teams[0]).toMatchObject({ personal: true, role: 'owner' });
    const drafts = await c.drafts();
    expect(drafts).toMatchObject({ name: 'Drafts', isDrafts: true, fileCount: 0 });
  });

  it('stores only a hash of the session token', async () => {
    const res = await json(s, '/api/auth/signup', { email: 'x@example.com', name: 'X', password: 'password1' });
    const token = cookieFrom(res).split('=')[1];
    const rows = s.app.facet.db.all<{ token_hash: string }>('SELECT token_hash FROM sessions');
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).not.toBe(token);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects duplicate emails (case-insensitive) and short passwords', async () => {
    await json(s, '/api/auth/signup', { email: 'dup@example.com', name: 'A', password: 'password1' });
    const dup = await json(s, '/api/auth/signup', { email: 'DUP@example.com', name: 'B', password: 'password1' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toEqual({ error: { code: 'email_taken', message: expect.any(String) } });
    const short = await json(s, '/api/auth/signup', { email: 'new@example.com', name: 'B', password: 'short' });
    expect(short.statusCode).toBe(400);
    expect(short.json().error.code).toBe('invalid_request');
  });

  it('login, me, logout', async () => {
    await json(s, '/api/auth/signup', { email: 'bob@example.com', name: 'Bob', password: 'password1' });
    const bad = await json(s, '/api/auth/login', { email: 'bob@example.com', password: 'nope-nope' });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('invalid_credentials');
    const unknown = await json(s, '/api/auth/login', { email: 'nobody@example.com', password: 'password1' });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json().error.code).toBe('invalid_credentials');

    const ok = await json(s, '/api/auth/login', { email: 'BOB@example.com', password: 'password1' });
    expect(ok.statusCode).toBe(200);
    const c = new Client(s.app, cookieFrom(ok));
    const me = await c.get('/api/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe('bob@example.com');

    const out = await c.post('/api/auth/logout');
    expect(out.statusCode).toBe(204);
    expect(String(out.headers['set-cookie'])).toMatch(/facet_session=;/);
    expect((await c.get('/api/auth/me')).statusCode).toBe(401);
  });

  it('PATCH me updates name and changes password only with the current password', async () => {
    const c = await signup(s.app, 'Cat');
    const renamed = await c.patch('/api/auth/me', { name: 'Catherine' });
    expect(renamed.json().user.name).toBe('Catherine');

    const noCurrent = await c.patch('/api/auth/me', { newPassword: 'new-password' });
    expect(noCurrent.statusCode).toBe(400);
    const wrong = await c.patch('/api/auth/me', { currentPassword: 'wrong-one', newPassword: 'new-password' });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe('invalid_password');

    // a second session (other device) is signed out by a password change
    const other = await json(s, '/api/auth/login', { email: c.user.email, password: 'correct horse' });
    const otherClient = new Client(s.app, cookieFrom(other));
    const changed = await c.patch('/api/auth/me', { currentPassword: 'correct horse', newPassword: 'new-password' });
    expect(changed.statusCode).toBe(200);
    expect((await c.get('/api/auth/me')).statusCode).toBe(200);
    expect((await otherClient.get('/api/auth/me')).statusCode).toBe(401);
    const relogin = await json(s, '/api/auth/login', { email: c.user.email, password: 'new-password' });
    expect(relogin.statusCode).toBe(200);
  });

  it('requires a session on protected routes', async () => {
    for (const url of ['/api/auth/me', '/api/teams', '/api/files', '/api/files/x/content', '/api/assets/x']) {
      const res = await s.app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(401);
      expect(res.json()).toEqual({ error: { code: 'unauthorized', message: expect.any(String) } });
    }
    const forged = await s.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: 'facet_session=forged' } });
    expect(forged.statusCode).toBe(401);
    expect((await s.app.inject({ method: 'GET', url: '/api/health' })).json()).toEqual({ ok: true });
  });

  it('expires sessions after 30 days', async () => {
    let t = 1_000_000;
    const s2 = await startTestServer({ now: () => t });
    try {
      const c = await signup(s2.app, 'Old');
      expect((await c.get('/api/auth/me')).statusCode).toBe(200);
      t += 31 * 24 * 60 * 60 * 1000;
      expect((await c.get('/api/auth/me')).statusCode).toBe(401);
    } finally {
      await s2.close();
    }
  });

  it('rate limits login attempts per IP + email', async () => {
    const s2 = await startTestServer({ rateLimit: { max: 10, windowMs: 60_000 } });
    try {
      await json(s2, '/api/auth/signup', { email: 'rl@example.com', name: 'R', password: 'password1' });
      for (let i = 0; i < 10; i++) {
        const r = await json(s2, '/api/auth/login', { email: 'rl@example.com', password: 'wrong-pass' });
        expect(r.statusCode).toBe(401);
      }
      const limited = await json(s2, '/api/auth/login', { email: 'rl@example.com', password: 'password1' });
      expect(limited.statusCode).toBe(429);
      expect(limited.json().error.code).toBe('rate_limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // a different email from the same IP is not affected
      const other = await json(s2, '/api/auth/login', { email: 'other@example.com', password: 'password1' });
      expect(other.statusCode).toBe(401);
    } finally {
      await s2.close();
    }
  });

  it('marks the cookie Secure when configured', async () => {
    const s2 = await startTestServer({ secureCookies: true });
    try {
      const r = await json(s2, '/api/auth/signup', { email: 'sec@example.com', name: 'S', password: 'password1' });
      expect(String(r.headers['set-cookie'])).toMatch(/Secure/);
    } finally {
      await s2.close();
    }
  });
});
