// Pure logic for the board chrome (no React): palettes, toolbar placement, selection classification,
// text helpers. Unit tested in logic.test.ts.
import { solid, unionRects, type FacetDoc, type Paint, type Rect, type SceneNode } from '@facet/shared';

// ---------- palettes ----------

export interface Swatch {
  name: string;
  hex: string;
}

/** Sticky note colours (first is the FigJam default yellow). */
export const STICKY_COLORS: Swatch[] = [
  { name: 'Yellow', hex: '#ffe299' },
  { name: 'Orange', hex: '#ffc47c' },
  { name: 'Red', hex: '#ffb0a8' },
  { name: 'Pink', hex: '#ffbde0' },
  { name: 'Violet', hex: '#dccbff' },
  { name: 'Blue', hex: '#b3e1ff' },
  { name: 'Green', hex: '#b4efc4' },
  { name: 'Grey', hex: '#d9d9d9' },
  { name: 'White', hex: '#ffffff' },
];

/** Fill / line palette (FigJam's solid colours, then their light tints, then neutrals). */
export const PALETTE: Swatch[][] = [
  [
    { name: 'Red', hex: '#f24822' },
    { name: 'Orange', hex: '#ffa629' },
    { name: 'Yellow', hex: '#ffcd29' },
    { name: 'Green', hex: '#14ae5c' },
    { name: 'Blue', hex: '#0d99ff' },
    { name: 'Violet', hex: '#9747ff' },
    { name: 'Pink', hex: '#ff66c4' },
  ],
  [
    { name: 'Light red', hex: '#ffc7c2' },
    { name: 'Light orange', hex: '#fcd19c' },
    { name: 'Light yellow', hex: '#ffe8a3' },
    { name: 'Light green', hex: '#bdf0d0' },
    { name: 'Light blue', hex: '#bde3ff' },
    { name: 'Light violet', hex: '#e4ccff' },
    { name: 'Light pink', hex: '#ffd1ee' },
  ],
  [
    { name: 'Black', hex: '#1e1e1e' },
    { name: 'Dark grey', hex: '#757575' },
    { name: 'Grey', hex: '#b3b3b3' },
    { name: 'Light grey', hex: '#e6e6e6' },
    { name: 'Lighter grey', hex: '#f5f5f5' },
    { name: 'White', hex: '#ffffff' },
  ],
];

export const ALL_SWATCHES: Swatch[] = [...PALETTE.flat(), ...STICKY_COLORS];

export function normalizeHex(hex: string): string {
  const h = hex.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(h)) return `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  return h;
}

function rgb(hex: string): [number, number, number] {
  const h = normalizeHex(hex);
  return [parseInt(h.slice(1, 3), 16) || 0, parseInt(h.slice(3, 5), 16) || 0, parseInt(h.slice(5, 7), 16) || 0];
}

/** The swatch whose colour is closest to `hex` (exact match wins), with its distance. */
export function nearestSwatch(hex: string, swatches: Swatch[] = ALL_SWATCHES): { swatch: Swatch; exact: boolean } {
  const target = normalizeHex(hex);
  const [r, g, b] = rgb(target);
  let best = swatches[0];
  let bestD = Infinity;
  for (const s of swatches) {
    if (normalizeHex(s.hex) === target) return { swatch: s, exact: true };
    const [r2, g2, b2] = rgb(s.hex);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return { swatch: best, exact: false };
}

export function colorName(hex: string): string {
  const { swatch, exact } = nearestSwatch(hex);
  return exact ? swatch.name : `${swatch.name} (custom)`;
}

/** First visible solid colour of a paint list, or null. */
export function firstSolid(paints: readonly Paint[] | undefined): string | null {
  const p = paints?.find((x) => x.type === 'solid' && x.visible);
  return p && p.type === 'solid' ? p.color : null;
}

/** Replaces the first solid paint's colour (or inserts a solid when none exists). */
export function withColor(paints: readonly Paint[] | undefined, hex: string): Paint[] {
  const list = (paints ?? []).map((p) => ({ ...p })) as Paint[];
  const i = list.findIndex((p) => p.type === 'solid');
  if (i >= 0) list[i] = { ...(list[i] as Paint), color: normalizeHex(hex), visible: true } as Paint;
  else list.unshift(solid(hex));
  return list;
}

// ---------- font sizes ----------

export const FONT_SIZES: { label: string; size: number }[] = [
  { label: 'Small', size: 16 },
  { label: 'Medium', size: 24 },
  { label: 'Large', size: 36 },
  { label: 'Extra large', size: 56 },
];

/** Label for the toolbar size select: the preset name, or the raw px value. */
export function sizeLabel(fontSize: number | undefined): string {
  const size = fontSize ?? 16;
  return FONT_SIZES.find((f) => f.size === size)?.label ?? `${Math.round(size)} px`;
}

export const FONT_FAMILIES: { label: string; family: string }[] = [
  { label: 'Sans', family: 'Inter' },
  { label: 'Serif', family: 'Georgia' },
  { label: 'Mono', family: 'Consolas' },
  { label: 'Handwritten', family: 'Comic Sans MS' },
];

export const STROKE_WEIGHTS = [1, 2, 3, 5, 8];

// ---------- stroke / dash ----------

export type StrokeStyle = 'none' | 'solid' | 'dashed';

export function strokeStyleOf(n: Pick<SceneNode, 'strokes' | 'strokeDash'>): StrokeStyle {
  if (!n.strokes.some((s) => s.visible)) return 'none';
  return n.strokeDash.length ? 'dashed' : 'solid';
}

export function dashFor(width: number): number[] {
  const w = Math.max(1, width);
  return [w * 3, w * 2];
}

// ---------- selection classification ----------

export type ToolbarKind = 'shape' | 'sticky' | 'connector' | 'section' | 'text' | 'multi' | 'other';

export function toolbarKindOf(nodes: readonly Pick<SceneNode, 'type'>[]): ToolbarKind | null {
  if (!nodes.length) return null;
  const types = new Set(nodes.map((n) => n.type));
  if (nodes.length > 1) return 'multi';
  const t = nodes[0].type;
  if (types.has('shape')) return 'shape';
  if (t === 'sticky' || t === 'connector' || t === 'section' || t === 'text') return t;
  return 'other';
}

// ---------- toolbar placement ----------

export interface Size {
  width: number;
  height: number;
}

/**
 * Where the dark contextual toolbar goes: centred above the selection, `gap` px above its top edge.
 * Flips below the selection when there is no room above, and is clamped into the viewport.
 */
export function toolbarPosition(
  selection: Rect,
  toolbar: Size,
  viewport: Size,
  opts: { gap?: number; margin?: number; topInset?: number; bottomInset?: number } = {},
): { left: number; top: number; placement: 'above' | 'below' } {
  const gap = opts.gap ?? 32;
  const margin = opts.margin ?? 8;
  const topInset = opts.topInset ?? 72; // clear of the top pills
  const bottomInset = opts.bottomInset ?? 72; // clear of the bottom toolbar
  let left = selection.x + selection.width / 2 - toolbar.width / 2;
  left = Math.max(margin, Math.min(left, viewport.width - toolbar.width - margin));
  let top = selection.y - gap - toolbar.height;
  let placement: 'above' | 'below' = 'above';
  if (top < topInset) {
    placement = 'below';
    top = selection.y + selection.height + gap;
  }
  const maxTop = viewport.height - bottomInset - toolbar.height;
  if (top > maxTop) top = Math.max(topInset, Math.min(top, maxTop));
  return { left: Math.round(left), top: Math.round(top), placement };
}

/** Selection bounds in screen coordinates (screen = page * zoom + offset). */
export function toScreenRect(r: Rect, v: { x: number; y: number; zoom: number }): Rect {
  return { x: r.x * v.zoom + v.x, y: r.y * v.zoom + v.y, width: r.width * v.zoom, height: r.height * v.zoom };
}

/** Page-space bounds of nodes, using their world matrices. */
export function worldBounds(doc: FacetDoc, ids: readonly string[]): Rect | null {
  const rects: Rect[] = [];
  for (const id of ids) {
    const n = doc.getNode(id);
    if (!n || n.type === 'page' || n.type === 'document') continue;
    const m = doc.getWorldMatrix(id);
    const pts = [
      [0, 0],
      [n.width, 0],
      [n.width, n.height],
      [0, n.height],
    ].map(([x, y]) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    rects.push({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) });
  }
  return unionRects(rects);
}

// ---------- text helpers ----------

const BULLET = '• ';

/** True when every non-empty line starts with a bullet. */
export function isBulleted(text: string): boolean {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  return lines.length > 0 && lines.every((l) => l.startsWith(BULLET));
}

/** Adds a bullet to every non-empty line, or removes them all when already bulleted. */
export function toggleBullets(text: string): string {
  if (isBulleted(text)) {
    return text
      .split('\n')
      .map((l) => (l.startsWith(BULLET) ? l.slice(BULLET.length) : l))
      .join('\n');
  }
  if (text === '') return BULLET;
  return text
    .split('\n')
    .map((l) => (l.trim() === '' || l.startsWith(BULLET) ? l : BULLET + l))
    .join('\n');
}

/** Accepts bare domains; rejects anything that is not http(s)/mailto. Returns null when invalid. */
export function normalizeLink(input: string): string | null {
  const v = input.trim();
  if (!v) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  try {
    const u = new URL(withScheme);
    if (!['http:', 'https:', 'mailto:'].includes(u.protocol)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

// ---------- zoom ----------

export function zoomLabel(zoom: number): string {
  const pct = zoom * 100;
  return `${pct >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10}%`;
}
