// Canvas 2D scene renderer. Public module (docs/ARCHITECTURE.md): `renderScene` draws nodes with
// full styling. Used by the editor canvas, thumbnails and the prototype viewer.
import {
  FRAME_LIKE_TYPES,
  IDENTITY,
  localMatrix,
  multiply,
  rectsIntersect,
  scale,
  transformRect,
  DEFAULT_TEXT_STYLE,
  type BlendMode,
  type Effect,
  type FacetDoc,
  type GradientPaint,
  type ImagePaint,
  type Matrix,
  type Paint,
  type Rect,
  type SceneNode,
} from '@facet/shared';
import { getImage, imageFailed } from './images';
import { fontString, layoutText, type TextLayout } from './text';
import { cornerRadii, isOpenShape, outlinePath, roundRectPath } from './shapes';
import {
  BOARD_TYPES,
  boardOutlinePath,
  drawBoardText,
  drawConnector,
  drawSectionTab,
  invalidateBoardLayouts,
} from '../../board/engine/draw';

export interface RenderOptions {
  /** Page → canvas (CSS px) transform. Default identity. */
  matrix?: Matrix;
  /** Device pixels per CSS px. Default 1. */
  pixelRatio?: number;
  /** Fills the whole canvas first when set. */
  background?: string | null;
  /** Page-space rectangle that is visible; nodes entirely outside are skipped. */
  cullRect?: Rect | null;
  /** Nodes not drawn at all (their children are skipped too). */
  skipIds?: ReadonlySet<string>;
  /** Text nodes whose glyphs are hidden (inline editing shows its own text). */
  hideTextIds?: ReadonlySet<string>;
  /** Board night mode: vector strokes in the default ink colour (MARKER_INK) are drawn in this colour instead. */
  inkColor?: string | null;
}

/** Default marker ink; boards redraw it via RenderOptions.inkColor so it stays visible at night. */
export const MARKER_INK = '#1e1e1e';

interface RenderContext {
  ctx: CanvasRenderingContext2D;
  doc: FacetDoc;
  base: Matrix;
  cull: Rect | null;
  skip: ReadonlySet<string> | null;
  hideText: ReadonlySet<string> | null;
  ink: string | null;
}

const COMPOSITE: Record<BlendMode, GlobalCompositeOperation> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'color-dodge': 'color-dodge',
  'color-burn': 'color-burn',
  'hard-light': 'hard-light',
  'soft-light': 'soft-light',
  difference: 'difference',
  exclusion: 'exclusion',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
};

/** `#rrggbb` + alpha → `rgba(...)`. Accepts 3/6/8 digit hex; invalid input gives transparent black. */
export function rgba(hex: string, alpha = 1): string {
  let h = (hex || '').replace('#', '');
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return `rgba(0,0,0,${alpha})`;
  let a = alpha;
  if (h.length === 8) a *= parseInt(h.slice(6, 8), 16) / 255;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

/**
 * Linear gradient line in node-local pixels. Direction (cos θ, sin θ), through the box centre,
 * long enough to reach the far corners (CSS-like). Shared with the SVG exporter.
 */
export function gradientLine(w: number, h: number, angle: number): { x1: number; y1: number; x2: number; y2: number } {
  const r = (angle * Math.PI) / 180;
  const dx = Math.cos(r);
  const dy = Math.sin(r);
  const half = Math.abs((w / 2) * dx) + Math.abs((h / 2) * dy);
  return { x1: w / 2 - dx * half, y1: h / 2 - dy * half, x2: w / 2 + dx * half, y2: h / 2 + dy * half };
}

function addStops(g: CanvasGradient, paint: GradientPaint): void {
  const stops = [...paint.stops].sort((a, b) => a.position - b.position);
  for (const s of stops) g.addColorStop(Math.max(0, Math.min(1, s.position)), rgba(s.color, s.opacity));
  if (!stops.length) g.addColorStop(0, 'rgba(0,0,0,0)');
}

/** A canvas style for solid and linear paints (radial/angular/image need `fillPaint`). */
function simpleStyle(ctx: CanvasRenderingContext2D, p: Paint, w: number, h: number): string | CanvasGradient {
  if (p.type === 'solid') return rgba(p.color, 1);
  if (p.type === 'linear') {
    const l = gradientLine(w, h, p.angle);
    const g = ctx.createLinearGradient(l.x1, l.y1, l.x2, l.y2);
    addStops(g, p);
    return g;
  }
  if (p.type === 'radial') {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) / 2);
    addStops(g, p);
    return g;
  }
  if (p.type === 'angular') {
    const g = ctx.createConicGradient((p.angle * Math.PI) / 180, w / 2, h / 2);
    addStops(g, p);
    return g;
  }
  return 'rgba(150,150,160,1)';
}

function drawImageFill(ctx: CanvasRenderingContext2D, p: ImagePaint, w: number, h: number): void {
  const img = getImage(p.assetId);
  if (!img || !img.naturalWidth) {
    // placeholder while loading / when missing
    ctx.fillStyle = imageFailed(p.assetId) ? '#f3d6d8' : '#e6e5ee';
    ctx.fillRect(0, 0, w, h);
    return;
  }
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  if (p.scaleMode === 'stretch') ctx.drawImage(img, 0, 0, w, h);
  else if (p.scaleMode === 'tile') {
    const pat = ctx.createPattern(img, 'repeat');
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, w, h);
    }
  } else {
    const s = p.scaleMode === 'fit' ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih);
    const dw = iw * s;
    const dh = ih * s;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
}

/** Fills `path` with one paint. Assumes the node-local transform is set. */
function fillPaint(ctx: CanvasRenderingContext2D, p: Paint, path: Path2D, w: number, h: number, rule: CanvasFillRule): void {
  if (p.type === 'solid' || p.type === 'linear') {
    ctx.fillStyle = simpleStyle(ctx, p, w, h);
    ctx.fill(path, rule);
    return;
  }
  ctx.save();
  ctx.clip(path, rule);
  if (p.type === 'image') drawImageFill(ctx, p, w, h);
  else {
    // elliptical gradients: draw in a unit box scaled to the node
    const sw = Math.max(Math.abs(w), 1e-6);
    const sh = Math.max(Math.abs(h), 1e-6);
    ctx.transform(sw, 0, 0, sh, 0, 0);
    let g: CanvasGradient;
    if (p.type === 'radial') g = ctx.createRadialGradient(0.5, 0.5, 0, 0.5, 0.5, 0.5);
    else g = ctx.createConicGradient((p.angle * Math.PI) / 180, 0.5, 0.5);
    addStops(g, p);
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 3, 3);
  }
  ctx.restore();
}

function visiblePaints(paints: Paint[] | undefined): Paint[] {
  return (paints ?? []).filter((p) => p.visible !== false && p.opacity > 0);
}

function linearScale(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
}

const FAR = 40000;

/** Path grown by `spread` (exact for rectangles, scaled about the centre otherwise). */
function spreadPath(n: SceneNode, path: Path2D, spread: number): Path2D {
  if (!spread) return path;
  const p = new Path2D();
  if (n.type === 'rectangle' || FRAME_LIKE_TYPES.has(n.type)) {
    const r = cornerRadii(n).map((v) => Math.max(0, v + spread)) as [number, number, number, number];
    const w = n.width + spread * 2;
    const h = n.height + spread * 2;
    if (w <= 0 || h <= 0) return p;
    const tmp = new Path2D();
    roundRectPath(tmp, w, h, r);
    p.addPath(tmp, new DOMMatrix([1, 0, 0, 1, -spread, -spread]));
    return p;
  }
  const sx = n.width ? (n.width + spread * 2) / n.width : 1;
  const sy = n.height ? (n.height + spread * 2) / n.height : 1;
  p.addPath(path, new DOMMatrix([sx, 0, 0, sy, n.width / 2 - (n.width / 2) * sx, n.height / 2 - (n.height / 2) * sy]));
  return p;
}

function shadowSetup(ctx: CanvasRenderingContext2D, full: Matrix, e: Effect, alpha: number): void {
  const s = linearScale(full);
  const ox = full[0] * e.x + full[2] * e.y;
  const oy = full[1] * e.x + full[3] * e.y;
  ctx.shadowColor = rgba(e.color, e.opacity * alpha);
  ctx.shadowBlur = Math.max(0, e.blur * s);
  ctx.shadowOffsetX = ox + FAR;
  ctx.shadowOffsetY = oy;
  ctx.setTransform(full[0], full[1], full[2], full[3], full[4] - FAR, full[5]);
}

function drawDropShadows(
  ctx: CanvasRenderingContext2D,
  n: SceneNode,
  full: Matrix,
  path: Path2D,
  alpha: number,
  hasFill: boolean,
  drawText?: () => void,
): void {
  for (const e of n.effects ?? []) {
    if (e.type !== 'drop-shadow' || e.visible === false) continue;
    ctx.save();
    shadowSetup(ctx, full, e, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#000';
    ctx.strokeStyle = '#000';
    if (drawText) drawText();
    else if (hasFill || !n.strokes.length) ctx.fill(spreadPath(n, path, e.spread), windingOf(n));
    else {
      ctx.lineWidth = n.strokeWidth;
      ctx.stroke(path);
    }
    ctx.restore();
  }
}

function drawInnerShadows(ctx: CanvasRenderingContext2D, n: SceneNode, full: Matrix, path: Path2D, alpha: number): void {
  for (const e of n.effects ?? []) {
    if (e.type !== 'inner-shadow' || e.visible === false) continue;
    ctx.save();
    ctx.clip(path, windingOf(n));
    const L = Math.max(Math.abs(n.width), Math.abs(n.height)) + e.blur * 3 + Math.abs(e.x) + Math.abs(e.y) + 100;
    const ring = new Path2D();
    ring.rect(-L, -L, n.width + 2 * L, n.height + 2 * L);
    ring.addPath(spreadPath(n, path, -e.spread));
    shadowSetup(ctx, full, e, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#000';
    ctx.fill(ring, 'evenodd');
    ctx.restore();
  }
}

function drawBackgroundBlur(ctx: CanvasRenderingContext2D, n: SceneNode, full: Matrix, path: Path2D): void {
  const e = (n.effects ?? []).find((x) => x.type === 'background-blur' && x.visible !== false);
  if (!e || e.blur <= 0) return;
  ctx.save();
  ctx.clip(path, windingOf(n));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = `blur(${(e.blur * linearScale(full)) / 2}px)`;
  try {
    ctx.drawImage(ctx.canvas, 0, 0);
  } catch {
    /* some canvases (e.g. tainted) cannot be read back */
  }
  ctx.restore();
  ctx.setTransform(full[0], full[1], full[2], full[3], full[4], full[5]);
}

function windingOf(n: SceneNode): CanvasFillRule {
  return n.windingRule === 'evenodd' ? 'evenodd' : 'nonzero';
}

function drawArrowhead(ctx: CanvasRenderingContext2D, x: number, dir: 1 | -1, sw: number): void {
  const size = Math.max(6, sw * 3);
  ctx.beginPath();
  ctx.moveTo(x + dir * sw * 0.5, 0);
  ctx.lineTo(x - dir * size, -size * 0.6);
  ctx.lineTo(x - dir * size, size * 0.6);
  ctx.closePath();
  ctx.fill();
}

const isInk = (p: Paint) => p.type === 'solid' && p.color.toLowerCase() === MARKER_INK;

/** `n` with default-ink strokes recoloured to `ink` (vectors only); `n` itself when nothing changes. */
function withInk(n: SceneNode, ink: string | null): SceneNode {
  if (!ink || n.type !== 'vector' || !n.strokes.some(isInk)) return n;
  return { ...n, strokes: n.strokes.map((p) => (isInk(p) ? { ...p, color: ink } : p)) };
}

function drawStrokes(ctx: CanvasRenderingContext2D, n: SceneNode, path: Path2D, alpha: number): void {
  const paints = visiblePaints(n.strokes);
  if (!paints.length || n.strokeWidth <= 0) return;
  const open = isOpenShape(n);
  const align = open ? 'center' : n.strokeAlign;
  const w = n.width;
  const h = n.height;
  ctx.lineCap = n.strokeCap;
  ctx.lineJoin = n.strokeJoin;
  ctx.miterLimit = 4;
  ctx.setLineDash(n.strokeDash?.length ? n.strokeDash : []);
  ctx.lineWidth = align === 'center' ? n.strokeWidth : n.strokeWidth * 2;
  for (const p of paints) {
    ctx.globalAlpha = alpha * p.opacity;
    const style = simpleStyle(ctx, p, w, h || 1);
    ctx.strokeStyle = style;
    if (align === 'inside') {
      ctx.save();
      ctx.clip(path, windingOf(n));
      ctx.stroke(path);
      ctx.restore();
    } else if (align === 'outside') {
      ctx.save();
      const L = Math.max(Math.abs(w), Math.abs(h)) + n.strokeWidth * 4 + 10;
      const ring = new Path2D();
      ring.rect(-L, -L, w + 2 * L, h + 2 * L);
      ring.addPath(path);
      ctx.clip(ring, 'evenodd');
      ctx.stroke(path);
      ctx.restore();
    } else ctx.stroke(path);
    if (n.type === 'line' && (n.arrowEnd === 'arrow' || n.arrowStart === 'arrow')) {
      ctx.fillStyle = style;
      ctx.setLineDash([]);
      if (n.arrowEnd === 'arrow') drawArrowhead(ctx, w, 1, n.strokeWidth);
      if (n.arrowStart === 'arrow') drawArrowhead(ctx, 0, -1, n.strokeWidth);
    }
  }
  ctx.setLineDash([]);
}

const layoutCache = new WeakMap<object, { epoch: number; layout: TextLayout }>();
let layoutEpoch = 0;

/** Invalidates cached text layouts (call after web fonts load). */
export function invalidateTextLayouts(): void {
  layoutEpoch++;
  invalidateBoardLayouts();
}

export function cachedLayout(n: SceneNode): TextLayout {
  const hit = layoutCache.get(n);
  if (hit && hit.epoch === layoutEpoch) return hit.layout;
  const layout = layoutText(n);
  layoutCache.set(n, { epoch: layoutEpoch, layout });
  return layout;
}

const supportsLetterSpacing =
  typeof CanvasRenderingContext2D !== 'undefined' && 'letterSpacing' in CanvasRenderingContext2D.prototype;

function drawTextGlyphs(
  ctx: CanvasRenderingContext2D,
  n: SceneNode,
  layout: TextLayout,
  mode: 'fill' | 'stroke',
): void {
  const style = { ...DEFAULT_TEXT_STYLE, ...(n.textStyle ?? {}) };
  ctx.font = fontString(style);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const ls = style.letterSpacing;
  if (supportsLetterSpacing) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${ls}px`;
  for (const line of layout.lines) {
    if (!line.text) continue;
    if (ls && !supportsLetterSpacing) {
      let x = line.x;
      for (const ch of [...line.text]) {
        if (mode === 'fill') ctx.fillText(ch, x, line.y);
        else ctx.strokeText(ch, x, line.y);
        x += ctx.measureText(ch).width + ls;
      }
    } else if (mode === 'fill') ctx.fillText(line.text, line.x, line.y);
    else ctx.strokeText(line.text, line.x, line.y);
    if (style.textDecoration !== 'none' && mode === 'fill') {
      const t = Math.max(1, style.fontSize / 14);
      const y = style.textDecoration === 'underline' ? line.y + style.fontSize * 0.12 : line.y - style.fontSize * 0.28;
      ctx.fillRect(line.x, y - t / 2, line.width, t);
    }
  }
  if (supportsLetterSpacing) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
}

function drawText(rc: RenderContext, n: SceneNode, full: Matrix, alpha: number): void {
  const { ctx } = rc;
  if (rc.hideText?.has(n.id)) return;
  const layout = cachedLayout(n);
  const w = Math.max(n.width, layout.width);
  const h = Math.max(n.height, layout.height);
  const fills = visiblePaints(n.fills);
  drawDropShadows(ctx, n, full, new Path2D(), alpha, true, () => drawTextGlyphs(ctx, n, layout, 'fill'));
  for (const p of fills) {
    ctx.globalAlpha = alpha * p.opacity;
    if (p.type === 'image') {
      ctx.fillStyle = 'rgba(120,120,130,1)';
    } else ctx.fillStyle = simpleStyle(ctx, p, w, h);
    drawTextGlyphs(ctx, n, layout, 'fill');
  }
  const strokes = visiblePaints(n.strokes);
  if (strokes.length && n.strokeWidth > 0) {
    ctx.lineWidth = n.strokeWidth;
    ctx.lineJoin = 'round';
    for (const p of strokes) {
      ctx.globalAlpha = alpha * p.opacity;
      ctx.strokeStyle = simpleStyle(ctx, p, w, h);
      drawTextGlyphs(ctx, n, layout, 'stroke');
    }
  }
}

/** Page-space bounds of a node box, grown by stroke and shadow/blur extents. */
function visualBounds(n: SceneNode, world: Matrix): Rect {
  const b = transformRect(world, { x: 0, y: 0, width: n.width, height: n.height });
  let m = n.strokeWidth * 2 + 2;
  for (const e of n.effects ?? []) {
    if (e.visible === false) continue;
    m = Math.max(m, e.blur * 2 + Math.abs(e.x) + Math.abs(e.y) + Math.max(0, e.spread));
  }
  if (n.type === 'line') m += Math.max(6, n.strokeWidth * 3);
  if (n.type === 'connector') m += Math.max(24, n.strokeWidth * 6);
  if (n.type === 'section') m += 40;
  if (n.type === 'text') m += (n.textStyle?.fontSize ?? 16) * 0.5;
  return { x: b.x - m, y: b.y - m, width: b.width + 2 * m, height: b.height + 2 * m };
}

function drawNode(rc: RenderContext, n: SceneNode, parentWorld: Matrix, alpha: number, filter: string): void {
  if (!n.visible || rc.skip?.has(n.id)) return;
  const { ctx, doc } = rc;
  if (n.type === 'page' || n.type === 'document') {
    for (const c of doc.getChildren(n.id)) drawNode(rc, c, IDENTITY, alpha, filter);
    return;
  }
  const world = multiply(parentWorld, localMatrix(n));
  const isFrame = FRAME_LIKE_TYPES.has(n.type);
  const clips = isFrame && !!n.clipContent;
  if (rc.cull && !rectsIntersect(visualBounds(n, world), rc.cull)) {
    // an unclipped container's children may stick out of its box
    if (n.type === 'group' || (!isFrame && n.type !== 'section') || clips) return;
    const a = alpha * n.opacity;
    for (const c of doc.getChildren(n.id)) drawNode(rc, c, world, a, filter);
    return;
  }
  const a = alpha * n.opacity;
  if (a <= 0.001) return;
  const full = multiply(rc.base, world);
  const blur = (n.effects ?? []).find((e) => e.type === 'layer-blur' && e.visible !== false && e.blur > 0);
  const myFilter = blur ? `blur(${(blur.blur * linearScale(full)) / 2}px)` : filter;
  const setup = () => {
    ctx.setTransform(full[0], full[1], full[2], full[3], full[4], full[5]);
    ctx.globalAlpha = a;
    ctx.globalCompositeOperation = COMPOSITE[n.blendMode] ?? 'source-over';
    ctx.filter = myFilter;
  };
  setup();

  if (n.type === 'group') {
    for (const c of doc.getChildren(n.id)) drawNode(rc, c, world, a, myFilter);
    return;
  }
  if (n.type === 'text') {
    drawText(rc, n, full, a);
    return;
  }

  if (n.type === 'connector') {
    drawConnector(ctx, doc, n, rc.base, a, !!rc.hideText?.has(n.id));
    return;
  }
  const isBoard = BOARD_TYPES.has(n.type);
  const path = isBoard ? boardOutlinePath(n) : outlinePath(n);
  const fills = isOpenShape(n) && n.type === 'line' ? [] : visiblePaints(n.fills);
  drawDropShadows(ctx, n, full, path, a, fills.length > 0);
  drawBackgroundBlur(ctx, n, full, path);
  ctx.filter = myFilter;
  for (const p of fills) {
    ctx.globalAlpha = a * p.opacity;
    fillPaint(ctx, p, path, n.width, n.height, windingOf(n));
  }
  ctx.globalAlpha = a;
  drawInnerShadows(ctx, n, full, path, a);

  if (isFrame) {
    const kids = doc.getChildren(n.id);
    if (kids.length) {
      if (clips) {
        ctx.save();
        ctx.clip(path);
      }
      for (const c of kids) drawNode(rc, c, world, a, myFilter);
      if (clips) ctx.restore();
      setup();
    }
  }
  if (n.type === 'section') {
    if (!n.contentsHidden) for (const c of doc.getChildren(n.id)) drawNode(rc, c, world, a, myFilter);
    setup();
  }
  drawStrokes(ctx, withInk(n, rc.ink), path, a);
  if (n.type === 'shape' || n.type === 'sticky') {
    ctx.globalAlpha = a;
    drawBoardText(ctx, n, !!rc.hideText?.has(n.id));
  } else if (n.type === 'section') {
    ctx.globalAlpha = a;
    drawSectionTab(ctx, n, !!rc.hideText?.has(n.id));
  }
}

/**
 * Draws the nodes `rootIds` (and their subtrees) with full styling. Each root is placed using its
 * parent's world matrix, so any node of a page can be rendered on its own. Pass a page id to draw
 * the whole page.
 */
export function renderScene(
  ctx: CanvasRenderingContext2D,
  doc: FacetDoc,
  rootIds: readonly string[],
  opts: RenderOptions = {},
): void {
  const pr = opts.pixelRatio ?? 1;
  const base = multiply(scale(pr, pr), opts.matrix ?? IDENTITY);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (opts.background) {
    ctx.fillStyle = opts.background;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  }
  const rc: RenderContext = {
    ctx,
    doc,
    base,
    cull: opts.cullRect ?? null,
    skip: opts.skipIds ?? null,
    hideText: opts.hideTextIds ?? null,
    ink: opts.inkColor ?? null,
  };
  for (const id of rootIds) {
    const n = doc.getNode(id);
    if (!n) continue;
    const parentWorld = n.parentId ? doc.getWorldMatrix(n.parentId) : IDENTITY;
    drawNode(rc, n, parentWorld, 1, 'none');
  }
  ctx.restore();
}
