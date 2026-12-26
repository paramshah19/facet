// Packages the desktop app into desktop/out/Facet-win32-x64/Facet.exe, with the repo root baked in
// so the packaged app can find the server and data. Run: npm run package (from desktop/).
import { packager } from '@electron/packager';
import { copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

writeFileSync(resolve(here, 'config.json'), JSON.stringify({ root }, null, 2));
copyFileSync(resolve(root, 'launcher', 'facet.ico'), resolve(here, 'facet.ico'));
rmSync(resolve(here, 'out'), { recursive: true, force: true });

const [dir] = await packager({
  dir: here,
  out: resolve(here, 'out'),
  name: 'Facet',
  executableName: 'Facet',
  platform: 'win32',
  arch: 'x64',
  icon: resolve(here, 'facet.ico'),
  asar: true,
  ignore: [/^\/out($|\/)/, /^\/node_modules($|\/)/, /^\/package\.mjs$/],
  win32metadata: { CompanyName: 'Facet', FileDescription: 'Facet', ProductName: 'Facet' },
});
console.log(`Packaged: ${resolve(dir, 'Facet.exe')}`);
