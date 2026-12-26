// Shared services handed to every route module.
import type { FastifyRequest } from 'fastify';
import type { User } from '@facet/shared';
import type { ApiKeys, RateLimiter, Sessions } from './auth';
import type { ContentStore } from './content';
import type { Db } from './db';
import { HttpError } from './errors';
import type { Permissions } from './permissions';

export interface AppContext {
  db: Db;
  perms: Permissions;
  sessions: Sessions;
  apiKeys: ApiKeys;
  content: ContentStore;
  dataDir: string;
  assetsDir: string;
  now: () => number;
  secureCookies: boolean;
  limiters: {
    login: RateLimiter;
    signup: RateLimiter;
    /** Login + signup attempts per IP regardless of the email (credential stuffing, account spam). */
    authIp: RateLimiter;
    /** State-changing API requests per signed-in user. */
    writes: RateLimiter;
  };
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the auth hook for every authenticated /api request. */
    user: User | null;
    /** True when the request was authenticated with a connection key instead of a browser session. */
    viaKey: boolean;
  }
  interface FastifyContextConfig {
    /** Route accepts multipart/form-data instead of JSON. */
    multipart?: boolean;
  }
}

export function currentUser(req: FastifyRequest): User {
  if (!req.user) throw new HttpError(401, 'unauthorized', 'Sign in required');
  return req.user;
}
