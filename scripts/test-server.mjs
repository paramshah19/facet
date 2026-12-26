// Starts Facet on port 3111 with a throwaway data folder (never your real boards). For trying features safely.
// Usage: node scripts/test-server.mjs   (data: <temp>/facet-test-data, delete it any time)
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const child = spawn(process.execPath, [join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(root, 'server', 'src', 'index.ts')], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PORT: '3111', HOST: '127.0.0.1', FACET_DATA_DIR: join(tmpdir(), 'facet-test-data') },
});
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
