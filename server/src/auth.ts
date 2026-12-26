// Password hashing, sessions and login rate limiting.
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { User } from '@facet/shared';
import type { Db } from './db';

export const SESSION_COOKIE = 'facet_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** Format: scrypt$N$r$p$<salt b64>$<hash b64> */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const { N, r, p, keylen } = SCRYPT;
  const key = await scrypt(password, salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return ['scrypt', N, r, p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Used when the email is unknown so login timing does not reveal whether an account exists. */
let dummyHash: Promise<string> | null = null;
export function getDummyHash(): Promise<string> {
  return (dummyHash ??= hashPassword(randomBytes(16).toString('hex')));
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar_color: string;
  password_hash: string;
  created_at: number;
}

export function toUser(row: UserRow): User {
  return { id: row.id, email: row.email, name: row.name, avatarColor: row.avatar_color, createdAt: row.created_at };
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

export class Sessions {
  constructor(
    private readonly db: Db,
    private readonly now: () => number,
  ) {}

  create(userId: string): string {
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    this.db.run(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      hashToken(token),
      userId,
      t,
      t + SESSION_TTL_MS,
    );
    // opportunistic cleanup of expired sessions
    this.db.run('DELETE FROM sessions WHERE expires_at <= ?', t);
    return token;
  }

  lookup(token: string | null): User | null {
    if (!token || token.length > 200) return null;
    const row = this.db.get<UserRow>(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`,
      hashToken(token),
      this.now(),
    );
    return row ? toUser(row) : null;
  }

  authenticate(cookieHeader: string | undefined): User | null {
    return this.lookup(readCookie(cookieHeader, SESSION_COOKIE));
  }

  destroy(token: string | null): void {
    if (token) this.db.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token));
  }

  /** Signs out every other device (after a password change). */
  destroyOthers(userId: string, keepToken: string | null): void {
    this.db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', userId, keepToken ? hashToken(keepToken) : '');
  }
}

export const API_KEY_PREFIX = 'fk_';

export interface ApiKeyInfo {
  id: string;
  name: string;
  /** First characters of the key, so the owner can tell keys apart. The full key is never stored. */
  prefix: string;
  createdAt: number;
  lastUsedAt: number | null;
}

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  created_at: number;
  last_used_at: number | null;
}

/** Connection keys: long random secrets that let a tool (like the Claude MCP server) act as one user. Revocable. */
export class ApiKeys {
  constructor(
    private readonly db: Db,
    private readonly now: () => number,
  ) {}

  /** Returns the secret once; only its hash is stored. */
  create(userId: string, name: string): { info: ApiKeyInfo; secret: string } {
    const secret = API_KEY_PREFIX + randomBytes(32).toString('base64url');
    const id = randomBytes(8).toString('hex');
    const t = this.now();
    const prefix = secret.slice(0, 7);
    this.db.run(
      'INSERT INTO api_keys (id, user_id, name, key_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      userId,
      name,
      hashToken(secret),
      prefix,
      t,
    );
    return { info: { id, name, prefix, createdAt: t, lastUsedAt: null }, secret };
  }

  list(userId: string): ApiKeyInfo[] {
    return this.db
      .all<ApiKeyRow>('SELECT id, name, prefix, created_at, last_used_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC', userId)
      .map((r) => ({ id: r.id, name: r.name, prefix: r.prefix, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
  }

  revoke(userId: string, id: string): boolean {
    return this.db.run('DELETE FROM api_keys WHERE id = ? AND user_id = ?', id, userId) > 0;
  }

  /** `Authorization: Bearer fk_...` header → the key's owner, or null. */
  authenticate(authHeader: string | undefined): User | null {
    if (!authHeader) return null;
    const m = /^Bearer (fk_[A-Za-z0-9_-]{20,100})$/.exec(authHeader.trim());
    if (!m) return null;
    const hash = hashToken(m[1]);
    const row = this.db.get<UserRow & { key_id: string }>(
      'SELECT u.*, k.id AS key_id FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = ?',
      hash,
    );
    if (!row) return null;
    this.db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', this.now(), row.key_id);
    return toUser(row);
  }
}

/** Fixed-window-ish sliding limiter kept in memory. Good enough for a single self-hosted process. */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  /** Records a hit; returns seconds to wait when over the limit, else 0. */
  hit(key: string): number {
    const t = this.now();
    if (this.hits.size > 10_000) this.sweep(t);
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return Math.max(1, Math.ceil((recent[0] + this.windowMs - t) / 1000));
    }
    recent.push(t);
    this.hits.set(key, recent);
    return 0;
  }

  private sweep(t: number): void {
    for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.windowMs)) this.hits.delete(k);
  }
}

const AVATAR_COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#3e63dd', '#8e4ec6', '#d6409f'];
export function randomAvatarColor(): string {
  return AVATAR_COLORS[randomBytes(1)[0] % AVATAR_COLORS.length];
}
