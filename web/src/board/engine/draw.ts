// Canvas drawing of whiteboard nodes (shape labels, sticky text/author, section tab, connectors)
// and the dotted board background. Called from the shared renderer (editor/engine/render.ts).
import { DEFAULT_TEXT_STYLE, type FacetDoc, type Matrix, type Point, type SceneNode, type TextStyleProps } from '@facet/shared';
import { fontString, layoutText, lineHeightPx, measureRun } from '../../editor/engine/text';
import { buildShapePath, shapeTextRect } from './shapeGeometry';
import { GLUE_GAP, bezierAt, connectorGeometry, connectorHidden, pointAtFraction, type ConnectorGeometry } from './connectors';
import { TAB_FONT_SIZE, TAB_PAD, sectionTabRect } from './sections';

export const BOARD_TYPES: ReadonlySet<string> = new Set(['sticky', 'shape', 'connector', 'section']);

export const BOARD_BG = '#f5f5f5';
export const BOARD_BG_DARK = '#1e1e1e';
/** How the default black marker ink is drawn at night. */
export const BOARD_INK_DARK = '#f5f5f5';

/** Night mode: <html data-theme="dark">. Board chrome colours follow it; node colours don't. */
function isDark(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';
}
const INK = '#1e1e1e';
const MUTED = 'rgba(0,0,0,0.5)';
export const STICKY_PAD = 20;

let epoch = 0;
/** Invalidate cached label layouts (fonts finished loading). */
export function invalidateBoardLayouts(): void {
  epoch++;
}

function rgba(hex: string, a = 1): string {
  let h = (hex || '').replace('#', '');
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const v = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(v)) return `rgba(0,0,0,${a})`;
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
}

function style(n: SceneNode): TextStyleProps {
  const s = { ...DEFAULT_TEXT_STYLE, ...(n.textStyle ?? {}) };
  // 'Inter' is the stored name; the loaded web font family is 'Inter Variable'
  if (s.fontFamily === 'Inter') s.fontFamily = 'Inter Variable';
  // FigJam labels read as medium weight
  if (s.fontWeight < 500) s.fontWeight = 500;
  return s;
}

const outlineCache = new WeakMap<object, Path2D>();

/** Cached outline of shape / sticky / section in local coordinates. */
export function boardOutlinePath(n: SceneNode): Path2D {
  let p = outlineCache.get(n);
  if (!p) {
    p = new Path2D();
    if (n.type === 'shape') buildShapePath(p, n.shapeType ?? 'square', n.width, n.height, n.cornerRadius);
    else if (n.type === 'section') p.roundRect(0, 0, n.width, n.height, n.cornerRadius || 8);
    else p.rect(0, 0, n.width, n.height);
    outlineCache.set(n, p);
  }
  return p;
}

interface LabelLayout {
  epoch: number;
  ox: number;
  oy: number;
  lines: { text: string; x: number; y: number }[];
  font: string;
  lh: number;
  fontSize: number;
}
const labelCache = new WeakMap<object, LabelLayout>();

/** Region of a node where its text is laid out, in local coordinates. */
export function labelRect(n: SceneNode): { x: number; y: number; width: number; height: number } {
  if (n.type === 'sticky') {
    const bottom = n.authorName ? 44 : STICKY_PAD;
    return { x: STICKY_PAD, y: STICKY_PAD, width: Math.max(8, n.width - STICKY_PAD * 2), height: Math.max(8, n.height - STICKY_PAD - bottom) };
  }
  return shapeTextRect(n.shapeType ?? 'square', n.width, n.height);
}

function layoutLabel(n: SceneNode): LabelLayout {
  const hit = labelCache.get(n);
  if (hit && hit.epoch === epoch) return hit;
  const r = labelRect(n);
  const st = style(n);
  const synthetic: SceneNode = { ...n, width: r.width, height: r.height, textAutoResize: 'none', textStyle: st };
  const lay = layoutText(synthetic);
  // vertically centered blocks that overflow keep their first line visible
  const shift = lay.height > r.height && st.verticalAlign !== 'top' ? (lay.height - r.height) / 2 : 0;
  const out: LabelLayout = {
    epoch,
    ox: r.x,
    oy: r.y - shift,
    lines: lay.lines.map((l) => ({ text: l.text, x: l.x, y: l.y })),
    font: fontString(st),
    lh: lineHeightPx(st),
    fontSize: st.fontSize,
  };
  labelCache.set(n, out);
  return out;
}

/** Draws a shape/sticky label (and the sticky author line). Local transform must be set. */
export function drawBoardText(ctx: CanvasRenderingContext2D, n: SceneNode, hideText: boolean): void {
  if (n.type === 'sticky' && n.authorName) {
    ctx.font = fontString({ ...style(n), fontSize: 13, fontWeight: 400 });
    ctx.fillStyle = MUTED;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(n.authorName, STICKY_PAD, n.height - 24);
  }
  if (hideText || !n.characters) return;
  const l = layoutLabel(n);
  ctx.font = l.font;
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  for (const line of l.lines) if (line.text) ctx.fillText(line.text, l.ox + line.x, l.oy + line.y);
}

/** Section title tab above the top-left corner. Local transform must be set. */
export function drawSectionTab(ctx: CanvasRenderingContext2D, n: SceneNode, hideText: boolean): void {
  const t = sectionTabRect(n);
  const dark = isDark();
  ctx.fillStyle = dark ? '#3a3a3a' : '#e6e6e6';
  ctx.beginPath();
  ctx.roundRect(t.x, t.y, t.width, t.height, 6);
  ctx.fill();
  if (hideText) return;
  ctx.font = fontString({ ...DEFAULT_TEXT_STYLE, fontFamily: 'Inter Variable', fontSize: TAB_FONT_SIZE, fontWeight: 600 });
  ctx.fillStyle = dark ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.9)';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  let text = n.name || 'Section';
  const maxW = t.width - TAB_PAD * 2;
  if (measureRun(text, { ...DEFAULT_TEXT_STYLE, fontFamily: 'Inter Variable', fontSize: TAB_FONT_SIZE, fontWeight: 600 }) > maxW) {
    while (text.length > 1 && ctx.measureText(text + '…').width > maxW) text = text.slice(0, -1);
    text += '…';
  }
  ctx.fillText(text, t.x + TAB_PAD, t.y + t.height / 2 + 0.5);
}

// ------------------------------------------------------------------ connectors

type Pt = Point;

function trimmedPolyline(pts: Pt[], startGap: number, endGap: number): Pt[] {
  const out = pts.map((p) => ({ ...p }));
  const cut = (arr: Pt[], gap: number): void => {
    if (gap <= 0 || arr.length < 2) return;
    const a = arr[0];
    const b = arr[1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len <= gap + 0.5) {
      if (arr.length > 2) arr.shift();
      return;
    }
    arr[0] = { x: a.x + ((b.x - a.x) / len) * gap, y: a.y + ((b.y - a.y) / len) * gap };
  };
  cut(out, startGap);
  out.reverse();
  cut(out, endGap);
  out.reverse();
  return out;
}

function splitBezier(b: Pt[], t: number): [Pt[], Pt[]] {
  const lerp = (p: Pt, q: Pt): Pt => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const a = lerp(b[0], b[1]);
  const bb = lerp(b[1], b[2]);
  const c = lerp(b[2], b[3]);
  const d = lerp(a, bb);
  const e = lerp(bb, c);
  const f = lerp(d, e);
  return [[b[0], a, d, f], [f, e, c, b[3]]];
}

function trimmedBezier(b: Pt[], startGap: number, endGap: number): Pt[] {
  const len = Math.hypot(b[3].x - b[0].x, b[3].y - b[0].y) || 1;
  let cur = b;
  if (startGap > 0) cur = splitBezier(cur, Math.min(0.45, startGap / (len * 1.1)))[1];
  if (endGap > 0) cur = splitBezier(cur, 1 - Math.min(0.45, endGap / (len * 1.1)))[0];
  return cur;
}

function drawHead(ctx: CanvasRenderingContext2D, kind: string | undefined, tip: Pt, dir: Pt, sw: number, color: string): void {
  if (!kind || kind === 'none') return;
  const k = sw / 3;
  const nx = -dir.y;
  const ny = dir.x;
  const at = (back: number, side: number): Pt => ({ x: tip.x - dir.x * back + nx * side, y: tip.y - dir.y * back + ny * side });
  ctx.save();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = sw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (kind === 'arrow') {
    const a = at(15 * k, 10 * k);
    const b = at(15 * k, -10 * k);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  } else if (kind === 'triangle') {
    const a = at(14 * k, 7 * k);
    const b = at(14 * k, -7 * k);
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'diamond') {
    const a = at(8 * k, 6 * k);
    const m = at(16 * k, 0);
    const b = at(8 * k, -6 * k);
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(a.x, a.y);
    ctx.lineTo(m.x, m.y);
    ctx.lineTo(b.x, b.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'circle') {
    const c = at(5 * k, 0);
    ctx.arc(c.x, c.y, 5 * k, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function roundedPolylinePath(ctx: CanvasRenderingContext2D, pts: Pt[], r: number): void {
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const rr = Math.min(r, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    ctx.arcTo(b.x, b.y, c.x, c.y, rr);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

const labelFontStyle = (n: SceneNode): TextStyleProps => style({ ...n, textStyle: { ...DEFAULT_TEXT_STYLE, fontSize: 14, ...(n.textStyle ?? {}) } } as SceneNode);

/** Chip rectangle (page space) for a connector label. */
export function connectorLabelBox(doc: FacetDoc, n: SceneNode, geo?: ConnectorGeometry): { cx: number; cy: number; width: number; height: number } | null {
  if (!n.characters) return null;
  const g = geo ?? connectorGeometry(doc, n);
  const { point } = pointAtFraction(g.polyline, n.labelPosition ?? 0.5);
  const st = labelFontStyle(n);
  const lines = n.characters.split(/\r?\n/);
  const w = Math.max(...lines.map((l) => measureRun(l, st))) + 16;
  return { cx: point.x, cy: point.y, width: Math.max(24, w), height: lines.length * lineHeightPx(st) + 8 };
}

/**
 * Draws a connector in page space. `base` is the page→canvas matrix (the renderer's base matrix).
 */
export function drawConnector(ctx: CanvasRenderingContext2D, doc: FacetDoc, n: SceneNode, base: Matrix, alpha: number, hideLabel: boolean): void {
  if (connectorHidden(doc, n)) return;
  const g = connectorGeometry(doc, n);
  const stroke = n.strokes.find((p) => p.visible !== false && p.type === 'solid');
  const color = stroke && stroke.type === 'solid' ? rgba(stroke.color, stroke.opacity) : rgba('#757575');
  const sw = Math.max(0.5, n.strokeWidth || 3);
  ctx.setTransform(base[0], base[1], base[2], base[3], base[4], base[5]);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = sw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(n.strokeDash?.length ? n.strokeDash : []);
  const sg = g.start.nodeId ? GLUE_GAP : 0;
  const eg = g.end.nodeId ? GLUE_GAP : 0;
  ctx.beginPath();
  let startTan: Pt;
  let endTan: Pt;
  let startTip: Pt;
  let endTip: Pt;
  if (g.lineType === 'curved') {
    const b = trimmedBezier(g.anchors, sg, eg);
    ctx.moveTo(b[0].x, b[0].y);
    ctx.bezierCurveTo(b[1].x, b[1].y, b[2].x, b[2].y, b[3].x, b[3].y);
    startTip = b[0];
    endTip = b[3];
    const t0 = bezierAt(b, 0.02);
    const t1 = bezierAt(b, 0.98);
    startTan = unit(startTip.x - t0.x, startTip.y - t0.y);
    endTan = unit(endTip.x - t1.x, endTip.y - t1.y);
  } else {
    const pts = trimmedPolyline(g.anchors, sg, eg);
    if (g.lineType === 'elbow') roundedPolylinePath(ctx, pts, 8);
    else {
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    }
    startTip = pts[0];
    endTip = pts[pts.length - 1];
    startTan = unit(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    endTan = unit(endTip.x - pts[pts.length - 2].x, endTip.y - pts[pts.length - 2].y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  drawHead(ctx, n.arrowEnd, endTip, endTan, sw, color);
  drawHead(ctx, n.arrowStart, startTip, startTan, sw, color);
  const box = connectorLabelBox(doc, n, g);
  if (box) {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(box.cx - box.width / 2, box.cy - box.height / 2, box.width, box.height, 6);
    ctx.fill();
    ctx.stroke();
    if (!hideLabel) {
      const st = labelFontStyle(n);
      ctx.font = fontString(st);
      ctx.fillStyle = INK;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      const lines = (n.characters ?? '').split(/\r?\n/);
      const lh = lineHeightPx(st);
      lines.forEach((t, i) => ctx.fillText(t, box.cx, box.cy - ((lines.length - 1) * lh) / 2 + i * lh + 0.5));
      ctx.textAlign = 'left';
    }
  }
}

function unit(x: number, y: number): Pt {
  const l = Math.hypot(x, y) || 1;
  return { x: x / l, y: y / l };
}

// ------------------------------------------------------------------ background

/**
 * Board background: #f5f5f5 (#1e1e1e at night) with a dot grid that scales with zoom (spacing doubles when zoomed
 * out so dots stay 12-24 CSS px apart). `ctx` may have any transform; it is reset.
 */
export function renderBoardBackground(
  ctx: CanvasRenderingContext2D,
  viewport: { x: number; y: number; zoom: number },
  size: { width: number; height: number },
  pixelRatio = 1,
  color = isDark() ? BOARD_BG_DARK : BOARD_BG,
): void {
  ctx.save();
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size.width, size.height);
  let screen = 24 * viewport.zoom;
  let guard = 0;
  while (screen < 12 && guard++ < 20) screen *= 2;
  while (screen > 48 && guard++ < 40) screen /= 2;
  if (viewport.zoom > 0.04) {
    const world = screen / viewport.zoom;
    const r = Math.max(1.3, Math.min(2, viewport.zoom * 1.6));
    ctx.fillStyle = isDark() ? '#4a4a4a' : '#bebebe';
    void world;
    const gx0 = Math.floor(-viewport.x / screen);
    const gy0 = Math.floor(-viewport.y / screen);
    for (let gx = gx0; gx * screen + viewport.x < size.width + screen; gx++) {
      const x = gx * screen + viewport.x;
      for (let gy = gy0; gy * screen + viewport.y < size.height + screen; gy++) {
        const y = gy * screen + viewport.y;
        ctx.fillRect(Math.round(x * pixelRatio) / pixelRatio - r / 2, Math.round(y * pixelRatio) / pixelRatio - r / 2, r, r);
      }
    }
  }
  ctx.restore();
}
