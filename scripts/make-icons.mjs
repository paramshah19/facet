// Renders web/public/facet.svg into PNG app icons (PWA) and a Windows .ico (launcher shortcut).
// Usage: node scripts/make-icons.mjs
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(resolve(root, 'web/public/facet.svg'), 'utf8');
const outDir = resolve(root, 'web/public/icons');
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage();
const render = async (size) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
  );
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
};

const pngs = {};
for (const size of [16, 32, 48, 180, 192, 256, 512]) {
  pngs[size] = await render(size);
  if ([180, 192, 512].includes(size)) writeFileSync(resolve(outDir, `facet-${size}.png`), pngs[size]);
}
await browser.close();

// ICO container with embedded PNGs (supported since Windows Vista).
const sizes = [16, 32, 48, 256];
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(s === 256 ? 0 : s, e);
  header.writeUInt8(s === 256 ? 0 : s, e + 1);
  header.writeUInt8(0, e + 2);
  header.writeUInt8(0, e + 3);
  header.writeUInt16LE(1, e + 4);
  header.writeUInt16LE(32, e + 6);
  header.writeUInt32LE(pngs[s].length, e + 8);
  header.writeUInt32LE(offset, e + 12);
  offset += pngs[s].length;
});
mkdirSync(resolve(root, 'launcher'), { recursive: true });
writeFileSync(resolve(root, 'launcher/facet.ico'), Buffer.concat([header, ...sizes.map((s) => pngs[s])]));
console.log('wrote web/public/icons/*.png and launcher/facet.ico');
