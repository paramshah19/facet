// Entry point: `npx tsx server/src/index.ts`. Env: PORT (3001), HOST (127.0.0.1), FACET_DATA_DIR (<repo>/data),
// FACET_SECURE_COOKIES=1 (Secure cookie, use behind HTTPS), FACET_TRUST_PROXY=1 (behind a reverse proxy).
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST || '127.0.0.1';
const dataDir = process.env.FACET_DATA_DIR ? resolve(process.env.FACET_DATA_DIR) : resolve(repoRoot, 'data');

const app = buildApp({ dataDir, logger: { level: process.env.LOG_LEVEL ?? 'info' } });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port, host });
  app.log.info({ dataDir }, 'Facet server ready');
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
