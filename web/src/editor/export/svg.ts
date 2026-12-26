// Standalone SVG serializer. Mirrors the canvas renderer (engine/render.ts): same outline geometry
// (engine/shapes.ts), same text layout (engine/text.ts), same gradient geometry.
import {
  DEFAULT_TEXT_STYLE,
  FRAME_LIKE_TYPES,
  IDENTITY,
  localMatrix,
  multiply,
  transformRect,
  translate,
  unionRects,
  type Effect,
  type FacetDoc,
  type GradientPaint,
  type Matrix,
  type Paint,
  type Rect,
  type SceneNode,
} from '@facet/shared';
import { buildOutline, cornerRadii, isOpenShape, roundRectPath } from '../engine/shapes';
import { layoutText, type TextLayout } from '../engine/text';
import { gradientLine } from '../engine/render';

/** An image fill's bytes, inlined as a data URI. */
export interface SvgImage {
  href: string;
  width: number;
  height: number;
}

export interface SvgOptions {
  /** Page-space region to export. Default: `exportBounds(doc, ids)`. */
  bounds?: Rect;
  /** Background color painted behind everything. */
  background?: string | null;
  /** assetId → inlined image. Missing images render as a grey placeholder. */
  images?: ReadonlyMap<string, SvgImage>;
  /** Renders an angular gradient to an image data URL (browser only). Null → linear fallback. */
  conicImage?: (paint: GradientPaint, w: number, h: number) => string | null;
}

const fmt = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
}

const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,30}|(rgb|hsl)a?\([0-9.,%\s/-]{1,60}\))$/;
/**
 * Colors come from the shared document, so a collaborator controls them. They end up inside XML attributes (and the
 * PDF export mounts the SVG in the live page), so anything that is not a plain hex / functional / named color is
 * replaced instead of being written out.
 */
export function safeColor(c: unknown): string {
  return typeof c === 'string' && SAFE_COLOR.test(c.trim()) ? c.trim() : '#000000';
}
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed as readonly unknown[]).includes(v) ? (v as T) : fallback;
const BLEND_CSS = ['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'] as const;

/** CanvasPath-compatible sink that records SVG path data. */
export class SvgPathBuilder {
  private parts: string[] = [];
  private cx = 0;
  private cy = 0;
  private sx = 0;
  private sy = 0;

  moveTo(x: number, y: number): void {
    this.parts.push(`M${fmt(x)} ${fmt(y)}`);
    this.cx = this.sx = x;
    this.cy = this.sy = y;
  }
  lineTo(x: number, y: number): void {
    this.parts.push(`L${fmt(x)} ${fmt(y)}`);
    this.cx = x;
    this.cy = y;
  }
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    this.parts.push(`C${fmt(x1)} ${fmt(y1)} ${fmt(x2)} ${fmt(y2)} ${fmt(x)} ${fmt(y)}`);
    this.cx = x;
    this.cy = y;
  }
  quadraticCurveTo(x1: number, y1: number, x: number, y: number): void {
    this.parts.push(`Q${fmt(x1)} ${fmt(y1)} ${fmt(x)} ${fmt(y)}`);
    this.cx = x;
    this.cy = y;
  }
  closePath(): void {
    this.parts.push('Z');
    this.cx = this.sx;
    this.cy = this.sy;
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.parts.push(`M${fmt(x)} ${fmt(y)}H${fmt(x + w)}V${fmt(y + h)}H${fmt(x)}Z`);
    this.cx = this.sx = x;
    this.cy = this.sy = y;
  }
  /** Full ellipses only (that is all the outline builder emits). */
  ellipse(cx: number, cy: number, rx: number, ry: number): void {
    const a = `A${fmt(rx)} ${fmt(ry)} 0 1 1`;
    this.parts.push(`M${fmt(cx + rx)} ${fmt(cy)}${a} ${fmt(cx - rx)} ${fmt(cy)}${a} ${fmt(cx + rx)} ${fmt(cy)}`);
    this.cx = this.sx = cx + rx;
    this.cy = this.sy = cy;
  }
  /** Canvas arcTo: tangent arc between the current point → (x1,y1) → (x2,y2). */
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void {
    const ux = this.cx - x1;
    const uy = this.cy - y1;
    const vx = x2 - x1;
    const vy = y2 - y1;
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (r <= 0 || lu < 1e-9 || lv < 1e-9) return this.lineTo(x1, y1);
    const u = { x: ux / lu, y: uy / lu };
    const v = { x: vx / lv, y: vy / lv };
    const cos = Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y));
    const theta = Math.acos(cos);
    if (theta < 1e-6 || Math.PI - theta < 1e-6) return this.lineTo(x1, y1);
    const d = r / Math.tan(theta / 2);
    const t1 = { x: x1 + u.x * d, y: y1 + u.y * d };
    const t2 = { x: x1 + v.x * d, y: y1 + v.y * d };
    const cross = u.x * v.y - u.y * v.x;
    this.lineTo(t1.x, t1.y);
    this.parts.push(`A${fmt(r)} ${fmt(r)} 0 0 ${cross < 0 ? 1 : 0} ${fmt(t2.x)} ${fmt(t2.y)}`);
    this.cx = t2.x;
    this.cy = t2.y;
  }
  toString(): string {
    return this.parts.join('');
  }
}

export function outlineD(n: SceneNode): string {
  const b = new SvgPathBuilder();
  buildOutline(b, n);
  return b.toString();
}

function spreadD(n: SceneNode, spread: number): { d: string; transform: string } {
  if (!spread) return { d: outlineD(n), transform: '' };
  if (n.type === 'rectangle' || FRAME_LIKE_TYPES.has(n.type)) {
    const b = new SvgPathBuilder();
    const r = cornerRadii(n).map((v) => Math.max(0, v + spread)) as [number, number, number, number];
    const w = n.width + spread * 2;
    const h = n.height + spread * 2;
    if (w <= 0 || h <= 0) return { d: '', transform: '' };
    roundRectPath(b, w, h, r);
    return { d: b.toString(), transform: `translate(${fmt(-spread)} ${fmt(-spread)})` };
  }
  const sx = n.width ? (n.width + spread * 2) / n.width : 1;
  const sy = n.height ? (n.height + spread * 2) / n.height : 1;
  return {
    d: outlineD(n),
    transform: `matrix(${fmt(sx)} 0 0 ${fmt(sy)} ${fmt(n.width / 2 - (n.width / 2) * sx)} ${fmt(n.height / 2 - (n.height / 2) * sy)})`,
  };
}

function matrixAttr(m: Matrix): string {
  if (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1) {
    return m[4] || m[5] ? ` transform="translate(${fmt(m[4])} ${fmt(m[5])})"` : '';
  }
  return ` transform="matrix(${m.map(fmt).join(' ')})"`;
}

function visiblePaints(paints: Paint[] | undefined): Paint[] {
  return (paints ?? []).filter((p) => p.visible !== false && p.opacity > 0);
}

/** Page-space bounds of nodes including outside strokes, shadows and blur. */
export function exportBounds(doc: FacetDoc, ids: readonly string[]): Rect | null {
  const rects: Rect[] = [];
  for (const id of ids) {
    const n = doc.getNode(id);
    if (!n || !n.visible) continue;
    const world = doc.getWorldMatrix(id);
    let w = n.width;
    let h = n.height;
    if (n.type === 'text') {
      const l = layoutText(n);
      w = Math.max(w, l.width);
      h = Math.max(h, l.height);
    }
    let m = 0;
    if (visiblePaints(n.strokes).length && n.strokeWidth > 0) {
      const align = isOpenShape(n) ? 'center' : n.strokeAlign;
      m = align === 'outside' ? n.strokeWidth : align === 'center' ? n.strokeWidth / 2 : 0;
      if (n.type === 'line' && (n.arrowEnd === 'arrow' || n.arrowStart === 'arrow')) m = Math.max(m, Math.max(6, n.strokeWidth * 3) * 0.6);
    }
    const local: Rect[] = [{ x: -m, y: -m, width: w + 2 * m, height: h + 2 * m }];
    for (const e of n.effects ?? []) {
      if (e.visible === false) continue;
      if (e.type === 'drop-shadow') {
        const g = e.blur + Math.max(0, e.spread);
        local.push({ x: e.x - g, y: e.y - g, width: w + 2 * g, height: h + 2 * g });
      } else if (e.type === 'layer-blur') {
        local.push({ x: -e.blur, y: -e.blur, width: w + 2 * e.blur, height: h + 2 * e.blur });
      }
    }
    for (const r of local) rects.push(transformRect(world, r));
  }
  return unionRects(rects);
}

class SvgWriter {
  defs: string[] = [];
  private seq = 0;
  constructor(
    readonly doc: FacetDoc,
    readonly opts: SvgOptions,
  ) {}

  id(prefix: string): string {
    return `${prefix}${++this.seq}`;
  }

  stops(p: GradientPaint): string {
    const stops = [...p.stops].sort((a, b) => a.position - b.position);
    return stops
      .map(
        (s) =>
          `<stop offset="${fmt(Math.max(0, Math.min(1, s.position)))}" stop-color="${safeColor(s.color)}"${s.opacity < 1 ? ` stop-opacity="${fmt(s.opacity)}"` : ''}/>`,
      )
      .join('');
  }

  linear(p: GradientPaint, w: number, h: number): string {
    const id = this.id('g');
    const l = gradientLine(w, h, p.angle);
    this.defs.push(
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${fmt(l.x1)}" y1="${fmt(l.y1)}" x2="${fmt(l.x2)}" y2="${fmt(l.y2)}">${this.stops(p)}</linearGradient>`,
    );
    return `url(#${id})`;
  }

  radial(p: GradientPaint, w: number, h: number): string {
    const id = this.id('g');
    this.defs.push(
      `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0.5" cy="0.5" r="0.5" gradientTransform="matrix(${fmt(w)} 0 0 ${fmt(h)} 0 0)">${this.stops(p)}</radialGradient>`,
    );
    return `url(#${id})`;
  }

  /** A fill/stroke value for gradient-capable paints (not image / angular image). */
  paintRef(p: Paint, w: number, h: number): string {
    if (p.type === 'solid') return safeColor(p.color);
    if (p.type === 'linear') return this.linear(p, w, h);
    if (p.type === 'radial') return this.radial(p, w, h);
    if (p.type === 'angular') return this.linear({ ...p }, w, h); // vector fallback for strokes/text
    return '#9696a0';
  }

  clip(d: string, rule?: string): string {
    const id = this.id('c');
    this.defs.push(`<clipPath id="${id}"><path d="${d}"${rule ? ` clip-rule="${rule}"` : ''}/></clipPath>`);
    return id;
  }

  filterBlur(stdDev: number, region: Rect): string {
    const id = this.id('f');
    this.defs.push(
      `<filter id="${id}" filterUnits="userSpaceOnUse" x="${fmt(region.x)}" y="${fmt(region.y)}" width="${fmt(region.width)}" height="${fmt(region.height)}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${fmt(stdDev)}"/></filter>`,
    );
    return id;
  }
}

function effectMargin(n: SceneNode, e: Effect): number {
  return Math.abs(e.x) + Math.abs(e.y) + e.blur * 3 + Math.abs(e.spread) + Math.max(n.strokeWidth, 0) * 2 + 4;
}

function regionFor(n: SceneNode, m: number, w = n.width, h = n.height): Rect {
  return { x: -m, y: -m, width: Math.abs(w) + 2 * m, height: Math.abs(h) + 2 * m };
}

function fillPaintEl(wr: SvgWriter, n: SceneNode, p: Paint, d: string, rule: string): string {
  const w = n.width;
  const h = n.height;
  const op = p.opacity < 1 ? ` fill-opacity="${fmt(p.opacity)}"` : '';
  const ruleAttr = rule === 'evenodd' ? ' fill-rule="evenodd"' : '';
  if (p.type === 'solid' || p.type === 'linear' || p.type === 'radial') {
    return `<path d="${d}" fill="${wr.paintRef(p, w, h)}"${op}${ruleAttr}/>`;
  }
  const clipId = wr.clip(d, rule === 'evenodd' ? 'evenodd' : undefined);
  const gop = p.opacity < 1 ? ` opacity="${fmt(p.opacity)}"` : '';
  if (p.type === 'angular') {
    const href = wr.opts.conicImage?.(p, w, h) ?? null;
    if (href) {
      return `<g clip-path="url(#${clipId})"${gop}><image href="${href}" x="0" y="0" width="${fmt(w)}" height="${fmt(h)}" preserveAspectRatio="none"/></g>`;
    }
    return `<path d="${d}" fill="${wr.linear(p, w, h)}"${op}${ruleAttr}/>`;
  }
  // image
  if (p.type !== 'image') return '';
  const img = wr.opts.images?.get(p.assetId);
  if (!img) return `<path d="${d}" fill="#e6e5ee"${op}${ruleAttr}/>`;
  if (p.scaleMode === 'tile') {
    const pid = wr.id('p');
    wr.defs.push(
      `<pattern id="${pid}" patternUnits="userSpaceOnUse" width="${fmt(img.width)}" height="${fmt(img.height)}"><image href="${img.href}" width="${fmt(img.width)}" height="${fmt(img.height)}"/></pattern>`,
    );
    return `<path d="${d}" fill="url(#${pid})"${op}${ruleAttr}/>`;
  }
  let x = 0;
  let y = 0;
  let iw = w;
  let ih = h;
  if (p.scaleMode !== 'stretch') {
    const s = p.scaleMode === 'fit' ? Math.min(w / img.width, h / img.height) : Math.max(w / img.width, h / img.height);
    iw = img.width * s;
    ih = img.height * s;
    x = (w - iw) / 2;
    y = (h - ih) / 2;
  }
  return `<g clip-path="url(#${clipId})"${gop}><image href="${img.href}" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(iw)}" height="${fmt(ih)}" preserveAspectRatio="none"/></g>`;
}

function dropShadows(wr: SvgWriter, n: SceneNode, shape: (fill: string, extra: string, spread: number) => string): string {
  let out = '';
  for (const e of n.effects ?? []) {
    if (e.type !== 'drop-shadow' || e.visible === false) continue;
    const fid = wr.filterBlur(e.blur / 2, regionFor(n, effectMargin(n, e)));
    const op = e.opacity < 1 ? ` fill-opacity="${fmt(e.opacity)}"` : '';
    out += `<g transform="translate(${fmt(e.x)} ${fmt(e.y)})" filter="url(#${fid})">${shape(safeColor(e.color), op, e.spread)}</g>`;
  }
  return out;
}

function innerShadows(wr: SvgWriter, n: SceneNode, d: string, rule: string): string {
  let out = '';
  for (const e of n.effects ?? []) {
    if (e.type !== 'inner-shadow' || e.visible === false) continue;
    const clipId = wr.clip(d, rule === 'evenodd' ? 'evenodd' : undefined);
    const L = Math.max(Math.abs(n.width), Math.abs(n.height)) + e.blur * 3 + Math.abs(e.x) + Math.abs(e.y) + 100;
    const big = { x: -L, y: -L, width: n.width + 2 * L, height: n.height + 2 * L };
    const inner = spreadD(n, -e.spread);
    // same as the canvas: a ring (everything outside the shrunk shape), offset, blurred, clipped to the shape
    const maskId = wr.id('m');
    wr.defs.push(
      `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="${fmt(big.x)}" y="${fmt(big.y)}" width="${fmt(big.width)}" height="${fmt(big.height)}">` +
        `<rect x="${fmt(big.x)}" y="${fmt(big.y)}" width="${fmt(big.width)}" height="${fmt(big.height)}" fill="#fff"/>` +
        `<path d="${inner.d}"${inner.transform ? ` transform="${inner.transform}"` : ''} fill="#000"/></mask>`,
    );
    const fid = wr.filterBlur(e.blur / 2, big);
    const op = e.opacity < 1 ? ` fill-opacity="${fmt(e.opacity)}"` : '';
    out +=
      `<g clip-path="url(#${clipId})"><g transform="translate(${fmt(e.x)} ${fmt(e.y)})" filter="url(#${fid})">` +
      `<rect x="${fmt(big.x)}" y="${fmt(big.y)}" width="${fmt(big.width)}" height="${fmt(big.height)}" fill="${safeColor(e.color)}"${op} mask="url(#${maskId})"/>` +
      `</g></g>`;
  }
  return out;
}

function strokes(wr: SvgWriter, n: SceneNode, d: string): string {
  const paints = visiblePaints(n.strokes);
  if (!paints.length || n.strokeWidth <= 0) return '';
  const align = isOpenShape(n) ? 'center' : n.strokeAlign;
  const sw = align === 'center' ? n.strokeWidth : n.strokeWidth * 2;
  const common =
    ` stroke-width="${fmt(sw)}"` +
    (n.strokeCap !== 'butt' ? ` stroke-linecap="${oneOf(n.strokeCap, ['round', 'square'] as const, 'round')}"` : '') +
    (n.strokeJoin !== 'miter' ? ` stroke-linejoin="${oneOf(n.strokeJoin, ['round', 'bevel'] as const, 'round')}"` : ' stroke-miterlimit="4"') +
    (n.strokeDash?.length ? ` stroke-dasharray="${n.strokeDash.map(fmt).join(' ')}"` : '');
  let out = '';
  for (const p of paints) {
    const ref = wr.paintRef(p, n.width, n.height || 1);
    const op = p.opacity < 1 ? ` stroke-opacity="${fmt(p.opacity)}"` : '';
    const el = `<path d="${d}" fill="none" stroke="${ref}"${op}${common}/>`;
    if (align === 'inside') {
      out += `<g clip-path="url(#${wr.clip(d, n.windingRule === 'evenodd' ? 'evenodd' : undefined)})">${el}</g>`;
    } else if (align === 'outside') {
      const L = Math.max(Math.abs(n.width), Math.abs(n.height)) + n.strokeWidth * 4 + 10;
      const ring = new SvgPathBuilder();
      ring.rect(-L, -L, n.width + 2 * L, n.height + 2 * L);
      const cid = wr.clip(`${ring}${d}`, 'evenodd');
      out += `<g clip-path="url(#${cid})">${el}</g>`;
    } else out += el;
    if (n.type === 'line' && (n.arrowEnd === 'arrow' || n.arrowStart === 'arrow')) {
      const size = Math.max(6, n.strokeWidth * 3);
      const head = (x: number, dir: number) =>
        `<path d="M${fmt(x + dir * n.strokeWidth * 0.5)} 0L${fmt(x - dir * size)} ${fmt(-size * 0.6)}L${fmt(x - dir * size)} ${fmt(size * 0.6)}Z" fill="${ref}"${p.opacity < 1 ? ` fill-opacity="${fmt(p.opacity)}"` : ''}/>`;
      if (n.arrowEnd === 'arrow') out += head(n.width, 1);
      if (n.arrowStart === 'arrow') out += head(0, -1);
    }
  }
  return out;
}

const FONT_FALLBACK = 'system-ui, sans-serif';

function textAttrs(n: SceneNode): string {
  const s = { ...DEFAULT_TEXT_STYLE, ...(n.textStyle ?? {}) };
  const family = `${/[\s"']/.test(s.fontFamily) ? `'${s.fontFamily.replace(/'/g, '')}'` : s.fontFamily}, ${FONT_FALLBACK}`;
  return (
    ` font-family="${escapeXml(family)}" font-size="${fmt(s.fontSize)}" font-weight="${Math.round(s.fontWeight)}"` +
    (s.italic ? ' font-style="italic"' : '') +
    (s.letterSpacing ? ` letter-spacing="${fmt(s.letterSpacing)}"` : '') +
    (s.textDecoration === 'underline' ? ' text-decoration="underline"' : s.textDecoration === 'strikethrough' ? ' text-decoration="line-through"' : '') +
    ' xml:space="preserve"'
  );
}

function tspans(layout: TextLayout): string {
  return layout.lines
    .filter((l) => l.text)
    .map((l) => `<tspan x="${fmt(l.x)}" y="${fmt(l.y)}">${escapeXml(l.text)}</tspan>`)
    .join('');
}

function textNode(wr: SvgWriter, n: SceneNode): string {
  const layout = layoutText(n);
  const w = Math.max(n.width, layout.width);
  const h = Math.max(n.height, layout.height);
  const attrs = textAttrs(n);
  const spans = tspans(layout);
  let out = '';
  out += dropShadows(wr, n, (fill, op) => `<text${attrs} fill="${fill}"${op}>${spans}</text>`);
  for (const p of visiblePaints(n.fills)) {
    const op = p.opacity < 1 ? ` fill-opacity="${fmt(p.opacity)}"` : '';
    out += `<text${attrs} fill="${wr.paintRef(p, w, h)}"${op}>${spans}</text>`;
  }
  const sp = visiblePaints(n.strokes);
  if (sp.length && n.strokeWidth > 0) {
    for (const p of sp) {
      const op = p.opacity < 1 ? ` stroke-opacity="${fmt(p.opacity)}"` : '';
      out += `<text${attrs} fill="none" stroke="${wr.paintRef(p, w, h)}"${op} stroke-width="${fmt(n.strokeWidth)}" stroke-linejoin="round">${spans}</text>`;
    }
  }
  return out;
}

function nodeEl(wr: SvgWriter, n: SceneNode, depth: number): string {
  if (!n.visible || depth > 200) return '';
  const doc = wr.doc;
  const blur = (n.effects ?? []).find((e) => e.type === 'layer-blur' && e.visible !== false && e.blur > 0);
  let attrs = matrixAttr(localMatrix(n));
  if (n.opacity < 1) attrs += ` opacity="${fmt(n.opacity)}"`;
  if (n.blendMode && (BLEND_CSS as readonly string[]).includes(n.blendMode)) attrs += ` style="mix-blend-mode:${n.blendMode}"`;
  if (blur) attrs += ` filter="url(#${wr.filterBlur(blur.blur / 2, regionFor(n, blur.blur * 3 + 10, Math.max(n.width, 1), Math.max(n.height, 1)))})"`;
  const name = ` data-name="${escapeXml(n.name)}"`;

  if (n.type === 'group') {
    const kids = doc.getChildren(n.id).map((c) => nodeEl(wr, c, depth + 1)).join('');
    return `<g${name}${attrs}>${kids}</g>`;
  }
  if (n.type === 'text') return `<g${name}${attrs}>${textNode(wr, n)}</g>`;

  const d = outlineD(n);
  const rule = n.windingRule === 'evenodd' ? 'evenodd' : 'nonzero';
  const fills = n.type === 'line' ? [] : visiblePaints(n.fills);
  let body = '';
  body += dropShadows(wr, n, (fill, op, spread) => {
    if (!fills.length && n.strokes.length) {
      return `<path d="${d}" fill="none" stroke="${fill}"${op.replace('fill-opacity', 'stroke-opacity')} stroke-width="${fmt(n.strokeWidth)}"/>`;
    }
    const s = spreadD(n, spread);
    return `<path d="${s.d}"${s.transform ? ` transform="${s.transform}"` : ''} fill="${fill}"${op}${rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}/>`;
  });
  for (const p of fills) body += fillPaintEl(wr, n, p, d, rule);
  body += innerShadows(wr, n, d, rule);
  if (FRAME_LIKE_TYPES.has(n.type)) {
    const kids = doc.getChildren(n.id).map((c) => nodeEl(wr, c, depth + 1)).join('');
    if (kids) body += n.clipContent ? `<g clip-path="url(#${wr.clip(d)})">${kids}</g>` : kids;
  }
  body += strokes(wr, n, d);
  return `<g${name}${attrs}>${body}</g>`;
}

/** Top-level nodes of a page (or the given ids, outermost only). */
export function resolveExportIds(doc: FacetDoc, pageId: string, ids: readonly string[]): string[] {
  if (!ids.length) return doc.getChildIds(pageId).filter((id) => doc.getNode(id)?.visible !== false);
  const set = new Set(ids);
  return ids.filter((id) => doc.has(id) && !doc.getAncestors(id).some((a) => set.has(a.id)));
}

/** Serializes nodes to a standalone SVG document string. */
export function serializeSvg(doc: FacetDoc, ids: readonly string[], opts: SvgOptions = {}): { svg: string; bounds: Rect } {
  const bounds = opts.bounds ?? exportBounds(doc, ids) ?? { x: 0, y: 0, width: 1, height: 1 };
  const wr = new SvgWriter(doc, opts);
  const offset = translate(-bounds.x, -bounds.y);
  let body = '';
  if (opts.background) body += `<rect width="${fmt(bounds.width)}" height="${fmt(bounds.height)}" fill="${safeColor(opts.background)}"/>`;
  for (const id of ids) {
    const n = doc.getNode(id);
    if (!n) continue;
    const parentWorld = n.parentId ? doc.getWorldMatrix(n.parentId) : IDENTITY;
    const m = multiply(offset, parentWorld);
    const el = nodeEl(wr, n, 0);
    if (!el) continue;
    const t = matrixAttr(m);
    body += t ? `<g${t}>${el}</g>` : el;
  }
  const defs = wr.defs.length ? `<defs>${wr.defs.join('')}</defs>` : '';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${fmt(bounds.width)}" height="${fmt(bounds.height)}" viewBox="0 0 ${fmt(bounds.width)} ${fmt(bounds.height)}" fill="none">` +
    defs +
    body +
    '</svg>';
  return { svg, bounds };
}
