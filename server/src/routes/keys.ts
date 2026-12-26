// Connection keys: let a tool (the Claude MCP server) act as the signed-in user. Managed from the browser only.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { McpSetup } from '@facet/shared';
import { z } from 'zod';
import { currentUser, type AppContext } from '../context';
import { HttpError, notFound } from '../errors';

const CreateKeyBody = z.object({ name: z.string().trim().min(1).max(60) });
const MAX_KEYS_PER_USER = 10;

const MCP_ENTRY = fileURLToPath(new URL('../../../mcp/src/index.ts', import.meta.url));
const TSX_CLI = fileURLToPath(new URL('../../../node_modules/tsx/dist/cli.mjs', import.meta.url));

/** The command that starts the Facet MCP server for `secret`, using this install's own files. */
function mcpSetup(req: FastifyRequest, secret: string): McpSetup {
  const host = (req.headers.host ?? 'localhost:3001').replace(/^localhost(?=:|$)/i, '127.0.0.1');
  const url = `${req.protocol}://${host}`;
  // the same way the desktop app starts the server: system Node running the repo's own tsx
  const local = existsSync(TSX_CLI);
  return {
    command: local ? 'node' : 'npx',
    args: local ? [TSX_CLI, MCP_ENTRY] : ['-y', 'tsx', MCP_ENTRY],
    env: { FACET_URL: url, FACET_KEY: secret },
  };
}

/** A key must never be able to mint, list or revoke keys: only a real browser session can. */
function requireSession(req: FastifyRequest) {
  const user = currentUser(req);
  if (req.viaKey) throw new HttpError(403, 'forbidden', 'Connection keys are managed from the Facet app, not with a key');
  return user;
}

export function registerKeyRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/keys', async (req) => {
    const user = requireSession(req);
    return { keys: ctx.apiKeys.list(user.id) };
  });

  app.post('/api/keys', async (req) => {
    const user = requireSession(req);
    const body = CreateKeyBody.parse(req.body);
    if (ctx.apiKeys.list(user.id).length >= MAX_KEYS_PER_USER) {
      throw new HttpError(400, 'too_many_keys', `You can have up to ${MAX_KEYS_PER_USER} connection keys. Revoke one first.`);
    }
    const { info, secret } = ctx.apiKeys.create(user.id, body.name);
    return { key: info, secret, setup: mcpSetup(req, secret) };
  });

  app.delete<{ Params: { keyId: string } }>('/api/keys/:keyId', async (req, reply) => {
    const user = requireSession(req);
    if (!ctx.apiKeys.revoke(user.id, req.params.keyId)) throw notFound('Key');
    return reply.status(204).send();
  });
}
