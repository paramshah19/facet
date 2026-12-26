// Export (design-tools workstream). Keep `exportNodes` signature stable (integration slot).
// - SVG: own serializer (./svg.ts), image fills inlined as data URIs.
// - PNG/JPG: drawn with the engine's canvas renderer (renderScene) at the requested scale, so the
//   result matches the canvas exactly and uses the fonts the page already loaded.
// - PDF: the SVG converted with jsPDF + svg2pdf.js on a page sized to the bounds.
import { DEFAULT_TEXT_STYLE, translate, type FacetDoc, type GradientPaint, type Rect, type SceneNode } from '@facet/shared';
import { exportBounds, resolveExportIds, serializeSvg, type SvgImage } from './svg';
import { assetUrl, loadImage } from '../engine/images';
import { renderScene } from '../engine/render';
import { fontString } from '../engine/text';

export type ExportFormat = 'png' | 'jpg' | 'svg' | 'pdf';

export interface ExportOptions {
  format: ExportFormat;
  /** Pixel density multiplier for raster formats. */
  scale: number;
  /** Include page background behind non-frame nodes. */
  background?: boolean;
}

export { serializeSvg, exportBounds, resolveExportIds } from './svg';

const MIME: Record<ExportFormat, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
};

/** Largest raster we try to allocate (browsers cap canvas area around 16k² / 268M px). */
const MAX_PIXELS = 120_000_000;

function subtreeNodes(doc: FacetDoc, ids: readonly string[]): SceneNode[] {
  const out: SceneNode[] = [];
  for (const id of ids) {
    const n = doc.getNode(id);
    if (!n) continue;
    out.push(n);
    for (const d of doc.getDescendantIds(id)) out.push(doc.getNode(d)!);
  }
  return out;
}

function imageAssetIds(nodes: SceneNode[]): Set<string> {
  const ids = new Set<string>();
  for (const n of nodes) for (const p of [...n.fills, ...n.strokes]) if (p.type === 'image' && p.visible !== false) ids.add(p.assetId);
  return ids;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Fetches image fills and inlines them as data URIs (with natural sizes for scale modes). */
export async function inlineImages(assetIds: Iterable<string>): Promise<Map<string, SvgImage>> {
  const out = new Map<string, SvgImage>();
  await Promise.all(
    [...assetIds].map(async (id) => {
      try {
        const res = await fetch(assetUrl(id), { credentials: 'same-origin' });
        if (!res.ok) return;
        const blob = await res.blob();
        const href = await blobToDataUrl(blob);
        const img = await loadImage(id);
        let width = img?.naturalWidth ?? 0;
        let height = img?.naturalHeight ?? 0;
        if (!width && typeof createImageBitmap !== 'undefined') {
          const bmp = await createImageBitmap(blob);
          width = bmp.width;
          height = bmp.height;
          bmp.close();
        }
        out.set(id, { href, width: width || 1, height: height || 1 });
      } catch {
        /* missing asset → placeholder */
      }
    }),
  );
  return out;
}

/** Angular gradients have no SVG primitive: render them with a canvas conic gradient. */
export function conicImage(paint: GradientPaint, w: number, h: number): string | null {
  if (typeof document === 'undefined') return null;
  const cw = Math.max(1, Math.min(2048, Math.round(w * 2)));
  const ch = Math.max(1, Math.min(2048, Math.round(h * 2)));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.createConicGradient !== 'function') return null;
  ctx.scale(cw, ch);
  const g = ctx.createConicGradient((paint.angle * Math.PI) / 180, 0.5, 0.5);
  for (const s of [...paint.stops].sort((a, b) => a.position - b.position)) {
    const n = parseInt(s.color.slice(1), 16);
    g.addColorStop(Math.max(0, Math.min(1, s.position)), `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${s.opacity})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1, 1);
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/** Makes sure every font used by text nodes is loaded before rasterizing. */
async function loadFonts(nodes: SceneNode[]): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const fonts = new Set<string>();
  for (const n of nodes) if (n.type === 'text') fonts.add(fontString({ ...DEFAULT_TEXT_STYLE, ...(n.textStyle ?? {}) }));
  await Promise.all([...fonts].map((f) => document.fonts.load(f).catch(() => [])));
  await document.fonts.ready;
}

function integerBounds(b: Rect): Rect {
  const x = Math.floor(b.x);
  const y = Math.floor(b.y);
  return { x, y, width: Math.max(1, Math.ceil(b.x + b.width) - x), height: Math.max(1, Math.ceil(b.y + b.height) - y) };
}

async function rasterize(doc: FacetDoc, ids: string[], bounds: Rect, opts: ExportOptions, background: string | null): Promise<Blob> {
  const nodes = subtreeNodes(doc, ids);
  await Promise.all([...imageAssetIds(nodes)].map((id) => loadImage(id)));
  await loadFonts(nodes);
  let scale = Math.max(0.01, opts.scale || 1);
  const area = bounds.width * bounds.height * scale * scale;
  if (area > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / area);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bounds.width * scale));
  canvas.height = Math.max(1, Math.round(bounds.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  const bg = opts.format === 'jpg' ? background ?? '#ffffff' : background;
  renderScene(ctx, doc, ids, { matrix: translate(-bounds.x, -bounds.y), pixelRatio: scale, background: bg });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image'))), MIME[opts.format], 0.92),
  );
}

async function svgBlob(doc: FacetDoc, ids: string[], bounds: Rect, background: string | null): Promise<{ svg: string; blob: Blob }> {
  const images = await inlineImages(imageAssetIds(subtreeNodes(doc, ids)));
  const { svg } = serializeSvg(doc, ids, { bounds, background, images, conicImage });
  return { svg, blob: new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${svg}`], { type: MIME.svg }) };
}

async function pdfBlob(svg: string, bounds: Rect): Promise<Blob> {
  const [{ jsPDF }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
  const w = Math.max(1, bounds.width);
  const h = Math.max(1, bounds.height);
  const pdf = new jsPDF({ unit: 'px', format: [w, h], orientation: w > h ? 'landscape' : 'portrait', hotfixes: ['px_scaling'] });
  const el = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  // svg2pdf reads computed styles, so the element must be in the document while converting
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;width:0;height:0;overflow:hidden';
  host.appendChild(document.importNode(el, true));
  document.body.appendChild(host);
  try {
    await pdf.svg(host.firstElementChild!, { x: 0, y: 0, width: w, height: h });
  } finally {
    host.remove();
  }
  return pdf.output('blob');
}

/** Renders the given nodes (or the whole page when ids is empty) to a downloadable Blob. */
export async function exportNodes(doc: FacetDoc, pageId: string, ids: string[], opts: ExportOptions): Promise<Blob> {
  const roots = resolveExportIds(doc, pageId, ids);
  if (!roots.length) throw new Error('Nothing to export');
  const raw = exportBounds(doc, roots);
  if (!raw) throw new Error('Nothing visible to export');
  const page = doc.getNode(pageId);
  const background = opts.background || !ids.length ? page?.backgroundColor ?? null : null;
  if (opts.format === 'png' || opts.format === 'jpg') return rasterize(doc, roots, integerBounds(raw), opts, background);
  const bounds = raw;
  const { svg, blob } = await svgBlob(doc, roots, bounds, background);
  if (opts.format === 'svg') return blob;
  return pdfBlob(svg, bounds);
}

export function exportFileName(name: string, format: ExportFormat, suffix = ''): string {
  const base = (name || 'Export').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Export';
  return `${base}${suffix}.${format}`;
}

/** Triggers a browser download of a blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
