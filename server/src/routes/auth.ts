import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  getDummyHash,
  hashPassword,
  randomAvatarColor,
  readCookie,
  toUser,
  verifyPassword,
  type UserRow,
} from '../auth';
import { currentUser, type AppContext } from '../context';
import { HttpError, badRequest, conflict } from '../errors';

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(8, 'Password must be at least 8 characters').max(200);
const name = z.string().trim().min(1).max(100);

const SignupBody = z.object({ email, name, password });
const LoginBody = z.object({ email, password: z.string().min(1).max(200) });
const UpdateMeBody = z.object({
  name: name.optional(),
  currentPassword: z.string().max(200).optional(),
  newPassword: password.optional(),
});

export function createPersonalWorkspace(ctx: AppContext, userId: string): void {
  const t = ctx.now();
  const teamId = nanoid(16);
  ctx.db.run('INSERT INTO teams (id, name, personal, created_at) VALUES (?, ?, 1, ?)', teamId, 'Personal', t);
  ctx.db.run('INSERT INTO team_members (team_id, user_id, role, created_at) VALUES (?, ?, ?, ?)', teamId, userId, 'owner', t);
  ctx.db.run(
    'INSERT INTO projects (id, team_id, name, is_drafts, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
    nanoid(16),
    teamId,
    'Drafts',
    t,
    t,
  );
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const setSessionCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: ctx.secureCookies,
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });

  const limit = (kind: 'login' | 'signup', req: FastifyRequest, key: string) => {
    const wait = Math.max(ctx.limiters.authIp.hit(`${kind}|${req.ip}`), ctx.limiters[kind].hit(`${req.ip}|${key}`));
    if (wait > 0) {
      throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in a minute.', {
        'retry-after': String(wait),
      });
    }
  };

  app.post('/api/auth/signup', async (req, reply) => {
    const raw = (req.body ?? {}) as { email?: unknown };
    limit('signup', req, String(raw.email ?? '').toLowerCase());
    const body = SignupBody.parse(req.body);
    if (ctx.db.get('SELECT 1 FROM users WHERE email = ?', body.email)) {
      throw conflict('email_taken', 'An account with this email already exists');
    }
    const hash = await hashPassword(body.password);
    const id = nanoid(16);
    const row = ctx.db.tx(() => {
      // re-check inside the transaction: another signup may have finished while we were hashing
      if (ctx.db.get('SELECT 1 FROM users WHERE email = ?', body.email)) {
        throw conflict('email_taken', 'An account with this email already exists');
      }
      ctx.db.run(
        'INSERT INTO users (id, email, name, avatar_color, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        body.email,
        body.name,
        randomAvatarColor(),
        hash,
        ctx.now(),
      );
      createPersonalWorkspace(ctx, id);
      return ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', id)!;
    });
    setSessionCookie(reply, ctx.sessions.create(id));
    return { user: toUser(row) };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const raw = (req.body ?? {}) as { email?: unknown };
    limit('login', req, String(raw.email ?? '').toLowerCase());
    const body = LoginBody.parse(req.body);
    const row = ctx.db.get<UserRow>('SELECT * FROM users WHERE email = ?', body.email);
    const ok = await verifyPassword(body.password, row?.password_hash ?? (await getDummyHash()));
    if (!row || !ok) throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect');
    setSessionCookie(reply, ctx.sessions.create(row.id));
    return { user: toUser(row) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    ctx.sessions.destroy(readCookie(req.headers.cookie, SESSION_COOKIE));
    reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: ctx.secureCookies });
    return reply.status(204).send();
  });

  app.get('/api/auth/me', async (req) => ({ user: currentUser(req) }));

  app.patch('/api/auth/me', async (req) => {
    const user = currentUser(req);
    const body = UpdateMeBody.parse(req.body);
    if (body.newPassword !== undefined) {
      if (!body.currentPassword) throw badRequest('Current password is required', 'invalid_password');
      const row = ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', user.id)!;
      if (!(await verifyPassword(body.currentPassword, row.password_hash))) {
        throw badRequest('Current password is incorrect', 'invalid_password');
      }
      const hash = await hashPassword(body.newPassword);
      ctx.db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, user.id);
      ctx.sessions.destroyOthers(user.id, readCookie(req.headers.cookie, SESSION_COOKIE));
    }
    if (body.name !== undefined) ctx.db.run('UPDATE users SET name = ? WHERE id = ?', body.name, user.id);
    return { user: toUser(ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', user.id)!) };
  });
}
