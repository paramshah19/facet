// Builds the Fastify app. Tests call buildApp() and use app.inject(); index.ts listens on a port.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { ApiKeys, RateLimiter, Sessions } from './auth';
import { registerCollab } from './collab';
import type { CollabDeps } from './collab/deps';
import { ContentStore } from './content';
import type { AppContext } from './context';
import { Db } from './db';
import { HttpError, registerErrorHandler, sendError } from './errors';
import { Permissions } from './permissions';
import { MAX_ASSET_BYTES, registerAssetRoutes } from './routes/assets';
import { registerAuthRoutes } from './routes/auth';
import { registerContentRoutes } from './routes/content';
import { registerFileRoutes } from './routes/files';
import { registerKeyRoutes } from './routes/keys';
import { registerTeamRoutes } from './routes/teams';

export interface BuildAppOptions {
  /** Directory for facet.db and assets/. Created if missing. */
  dataDir: string;
  logger?: FastifyServerOptions['logger'];
  /** Built web app to serve (SPA fallback). Default `<repo>/web/dist`; null disables. Ignored when missing. */
  webDist?: string | null;
  /** Mark the session cookie `Secure`. Default: FACET_SECURE_COOKIES=1. */
  secureCookies?: boolean;
  /** Trust X-Forwarded-* (behind a reverse proxy). Default: FACET_TRUST_PROXY=1. */
  trustProxy?: boolean;
  /** Clock, injectable for tests. */
  now?: () => number;
  /** Minimum time between automatic versions while a file is being edited. Default 30 minutes. */
  autoVersionIntervalMs?: number;
  /** Login/signup attempts allowed per IP+email per window. Default 10 per minute. */
  rateLimit?: { max: number; windowMs: number };
  /** Login/signup attempts allowed per IP across all emails. Default: 10x `rateLimit.max`. */
  authIpRateLimit?: { max: number; windowMs: number };
  /** State-changing requests allowed per signed-in user per window. Default 600 per minute. */
  writeRateLimit?: { max: number; windowMs: number };
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Server services; exposed for tests and the collab workstream. */
    facet: AppContext & { collab: CollabDeps };
  }
}

const DEFAULT_WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url));

/** Routes reachable without a session. */
const PUBLIC_ROUTES = new Set(['GET /api/health', 'POST /api/auth/signup', 'POST /api/auth/login', 'POST /api/auth/logout']);

function pathOf(url: string): string {
  const q = url.indexOf('?');
  return q < 0 ? url : url.slice(0, q);
}

/**
 * Content-Security-Policy for the SPA's HTML. The built app has no inline scripts; styles need 'unsafe-inline'
 * because React sets style attributes. Images may be data:/blob: (canvas thumbnails, exports); fonts are
 * self-hosted. The WebSocket host is listed explicitly because 'self' does not cover ws: in every browser.
 */
export function spaCsp(host: string | undefined): string {
  const h = host && /^[a-z0-9.:[\]-]{1,255}$/i.test(host) ? host : null;
  const connect = ["'self'", ...(h ? [`ws://${h}`, `wss://${h}`] : [])].join(' ');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connect}`,
    "worker-src 'self' blob:",
    "media-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

function mediaType(header: string | undefined): string {
  return (header ?? '').split(';')[0].trim().toLowerCase();
}

export function buildApp(opts: BuildAppOptions): FastifyInstance {
  const dataDir = resolve(opts.dataDir);
  const assetsDir = join(dataDir, 'assets');
  mkdirSync(assetsDir, { recursive: true });
  const now = opts.now ?? Date.now;
  const db = new Db(dataDir);
  const limit = opts.rateLimit ?? { max: 10, windowMs: 60_000 };
  const ipLimit = opts.authIpRateLimit ?? { max: limit.max * 10, windowMs: limit.windowMs };
  const writeLimit = opts.writeRateLimit ?? { max: 600, windowMs: 60_000 };

  const ctx: AppContext = {
    db,
    perms: new Permissions(db),
    sessions: new Sessions(db, now),
    apiKeys: new ApiKeys(db, now),
    content: new ContentStore(db, now, opts.autoVersionIntervalMs ?? 30 * 60 * 1000),
    dataDir,
    assetsDir,
    now,
    secureCookies: opts.secureCookies ?? process.env.FACET_SECURE_COOKIES === '1',
    limiters: {
      login: new RateLimiter(limit.max, limit.windowMs, now),
      signup: new RateLimiter(limit.max, limit.windowMs, now),
      authIp: new RateLimiter(ipLimit.max, ipLimit.windowMs, now),
      writes: new RateLimiter(writeLimit.max, writeLimit.windowMs, now),
    },
  };

  const collab: CollabDeps = {
    authenticate: (header) => ctx.sessions.authenticate(header),
    getFileRole: (userId, fileId) => ctx.perms.getFileRole(userId, fileId),
    loadState: (fileId) => ctx.content.load(fileId),
    saveUpdate: (fileId, update, userId) => ctx.content.saveUpdate(fileId, update, userId),
    onRestore: (listener) => ctx.content.onRestore(listener),
  };

  const app = Fastify({
    logger: opts.logger ?? false,
    trustProxy: opts.trustProxy ?? process.env.FACET_TRUST_PROXY === '1',
    bodyLimit: 1024 * 1024,
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && /^[\w.-]{1,64}$/.test(incoming) ? incoming : randomUUID();
    },
  });
  app.decorate('facet', { ...ctx, collab });
  app.decorateRequest('user', null);
  app.decorateRequest('viaKey', false);
  app.addHook('onClose', async () => db.close());

  registerErrorHandler(app);

  // Raw bodies for content (Yjs updates) and thumbnails. Size limits are set per route.
  app.addContentTypeParser(['application/octet-stream', 'image/png'], { parseAs: 'buffer' }, (_req, body, done) =>
    done(null, body),
  );

  app.addHook('onRequest', async (req) => {
    const path = pathOf(req.url);
    if (!path.startsWith('/api/')) return;
    req.user = ctx.sessions.authenticate(req.headers.cookie);
    if (!req.user) {
      req.user = ctx.apiKeys.authenticate(req.headers.authorization);
      req.viaKey = !!req.user;
    }
    if (!req.user && !PUBLIC_ROUTES.has(`${req.method} ${path}`)) {
      throw new HttpError(401, 'unauthorized', 'Sign in required');
    }
    if (req.user && req.method !== 'GET' && req.method !== 'HEAD') {
      const wait = ctx.limiters.writes.hit(req.user.id);
      if (wait > 0) {
        throw new HttpError(429, 'rate_limited', 'Too many requests. Slow down for a moment.', { 'retry-after': String(wait) });
      }
    }
    // JSON mutations must say so: blocks cross-site "simple" form posts.
    if (req.method === 'POST' || req.method === 'PATCH') {
      const type = mediaType(req.headers['content-type']);
      const expected = req.routeOptions.config?.multipart ? 'multipart/form-data' : 'application/json';
      if (type !== expected) throw new HttpError(415, 'unsupported_media_type', `Expected content-type ${expected}`);
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'SAMEORIGIN');
    reply.header('x-request-id', req.id);
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    if (ctx.secureCookies) reply.header('strict-transport-security', 'max-age=15552000; includeSubDomains');
    if (!pathOf(req.url).startsWith('/api/') && mediaType(String(reply.getHeader('content-type') ?? '')) === 'text/html') {
      reply.header('content-security-policy', spaCsp(req.headers.host));
    }
    if (pathOf(req.url).startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.register(cookie);
  app.register(multipart, { limits: { fileSize: MAX_ASSET_BYTES, files: 1, fields: 10, parts: 20 } });
  // a little above the collab layer's own 16 MB message limit (which closes with 1009)
  app.register(websocket, { options: { maxPayload: 17 * 1024 * 1024 } });

  const webDist = opts.webDist === undefined ? DEFAULT_WEB_DIST : opts.webDist;
  const serveWeb = !!webDist && existsSync(join(webDist, 'index.html'));
  if (serveWeb) {
    app.register(fastifyStatic, {
      root: webDist!,
      wildcard: true,
      index: ['index.html'],
      cacheControl: false,
      setHeaders: (res, filePath) => {
        const normalized = filePath.replace(/\\/g, '/');
        res.setHeader(
          'cache-control',
          normalized.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
  }

  app.register(async (api) => {
    api.get('/api/health', async () => ({ ok: true }));
    registerAuthRoutes(api, ctx);
    registerTeamRoutes(api, ctx);
    registerKeyRoutes(api, ctx);
    registerFileRoutes(api, ctx);
    registerContentRoutes(api, ctx);
    registerAssetRoutes(api, ctx);
    await registerCollab(api, collab);
  });

  app.setNotFoundHandler((req, reply) => {
    const path = pathOf(req.url);
    const lastSegment = path.slice(path.lastIndexOf('/') + 1);
    const isPage = (req.method === 'GET' || req.method === 'HEAD') && !lastSegment.includes('.');
    if (serveWeb && isPage && path !== '/api' && !path.startsWith('/api/')) {
      return reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8').sendFile('index.html');
    }
    return sendError(reply, 404, 'not_found', 'Route not found');
  });

  return app;
}
