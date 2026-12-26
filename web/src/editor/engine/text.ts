// Text layout shared by the canvas renderer, the inline editor and the SVG exporter.
// Public module: keep `layoutText` and `fontString` signatures stable (docs/ARCHITECTURE.md).
import { DEFAULT_TEXT_STYLE, type SceneNode, type TextStyleProps } from '@facet/shared';

export interface TextLine {
  text: string;
  /** Left edge of the line in node-local coordinates (after alignment). */
  x: number;
  /** Baseline in node-local coordinates. */
  y: number;
  width: number;
}

export interface TextLayout {
  lines: TextLine[];
  /** Width of the widest line (the natural width). */
  width: number;
  /** Total height of all lines. */
  height: number;
}

/** Measures the advance width of a string in the given CSS font. Swappable for tests. */
export type TextMeasurer = (text: string, font: string) => number;

let measureCtx: CanvasRenderingContext2D | null | undefined;
const widthCache = new Map<string, number>();

function canvasMeasure(text: string, font: string): number {
  if (measureCtx === undefined) {
    try {
      measureCtx = document.createElement('canvas').getContext('2d');
    } catch {
      measureCtx = null;
    }
  }
  if (!measureCtx) return text.length * parseFloat(font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? '16') * 0.55;
  const key = font + '\u0000' + text;
  const hit = widthCache.get(key);
  if (hit !== undefined) return hit;
  measureCtx.font = font;
  const w = measureCtx.measureText(text).width;
  if (widthCache.size > 20000) widthCache.clear();
  widthCache.set(key, w);
  return w;
}

let measurer: TextMeasurer = canvasMeasure;

/** Replace the measuring function (unit tests) or reset with `null`. */
export function setTextMeasurer(m: TextMeasurer | null): void {
  measurer = m ?? canvasMeasure;
  widthCache.clear();
  metricsCache.clear();
}

/** Clears cached widths (call when web fonts finish loading). */
export function clearTextCache(): void {
  widthCache.clear();
  metricsCache.clear();
}

const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui']);

function quoteFamily(family: string): string {
  const f = family.trim();
  if (!f) return 'sans-serif';
  if (GENERIC.has(f) || /^["'].*["']$/.test(f)) return f;
  return `"${f.replace(/"/g, '')}"`;
}

/** CSS font shorthand for a text style, e.g. `italic 600 16px "Inter", sans-serif`. */
export function fontString(style: TextStyleProps): string {
  const s = { ...DEFAULT_TEXT_STYLE, ...style };
  const parts: string[] = [];
  if (s.italic) parts.push('italic');
  parts.push(String(Math.round(s.fontWeight)));
  parts.push(`${Math.max(0.5, s.fontSize)}px`);
  return `${parts.join(' ')} ${quoteFamily(s.fontFamily)}, system-ui, sans-serif`;
}

/** Effective line height in px (0 = auto = 1.2 × font size). */
export function lineHeightPx(style: TextStyleProps): number {
  return style.lineHeight > 0 ? style.lineHeight : style.fontSize * 1.2;
}

export function applyTextCase(text: string, textCase: TextStyleProps['textCase']): string {
  switch (textCase) {
    case 'upper':
      return text.toUpperCase();
    case 'lower':
      return text.toLowerCase();
    case 'title':
      return text.replace(/(^|[\s\-_(["'])(\p{L})/gu, (_m, pre: string, ch: string) => pre + ch.toUpperCase());
    default:
      return text;
  }
}

/** Width of a run including letter spacing (applied after every character, like CSS). */
export function measureRun(text: string, style: TextStyleProps): number {
  if (!text) return 0;
  return measurer(text, fontString(style)) + style.letterSpacing * [...text].length;
}

const metricsCache = new Map<string, { ascent: number; descent: number }>();

/** Font ascent/descent in px for a CSS font (falls back to typical UI font metrics). */
export function fontMetrics(style: TextStyleProps): { ascent: number; descent: number } {
  const font = fontString(style);
  const hit = metricsCache.get(font);
  if (hit) return hit;
  let out = { ascent: style.fontSize * 0.969, descent: style.fontSize * 0.242 };
  if (measurer === canvasMeasure) {
    canvasMeasure('', font);
    if (measureCtx) {
      measureCtx.font = font;
      const m = measureCtx.measureText('Hg');
      if (m.fontBoundingBoxAscent > 0) out = { ascent: m.fontBoundingBoxAscent, descent: m.fontBoundingBoxDescent };
    }
  }
  metricsCache.set(font, out);
  return out;
}

/** Distance from the top of a line box to the baseline (CSS half-leading model). */
export function baselineOffset(style: TextStyleProps): number {
  const lh = lineHeightPx(style);
  const { ascent, descent } = fontMetrics(style);
  return lh / 2 + (ascent - descent) / 2;
}

/** Splits a word that is wider than the line into character chunks. */
function breakWord(word: string, style: TextStyleProps, maxWidth: number): string[] {
  const out: string[] = [];
  let piece = '';
  for (const ch of [...word]) {
    if (piece && measureRun((piece + ch).trimEnd(), style) > maxWidth + 0.01) {
      out.push(piece);
      piece = ch;
    } else piece += ch;
  }
  out.push(piece);
  return out;
}

/** Splits one paragraph into lines that fit `maxWidth` (greedy, breaks over-long words). */
export function wrapParagraph(text: string, style: TextStyleProps, maxWidth: number): string[] {
  if (text === '') return [''];
  const tokens = text.match(/\S+\s*|\s+/g) ?? [text];
  const lines: string[] = [];
  let cur = '';
  for (const tok of tokens) {
    const candidate = cur + tok;
    if (measureRun(candidate.trimEnd(), style) <= maxWidth + 0.01) {
      cur = candidate;
      continue;
    }
    if (cur.trim() !== '') lines.push(cur.trimEnd());
    cur = '';
    if (tok.trim() === '') continue;
    if (measureRun(tok.trimEnd(), style) <= maxWidth + 0.01) {
      cur = tok;
      continue;
    }
    const pieces = breakWord(tok.trimEnd(), style, maxWidth);
    lines.push(...pieces.slice(0, -1));
    cur = pieces[pieces.length - 1] + tok.slice(tok.trimEnd().length);
  }
  lines.push(cur.trimEnd());
  return lines;
}

/**
 * Lays out a text node in its local box. Auto-width nodes ('width') never wrap; 'height' and
 * 'none' wrap at the node width. Lines are aligned horizontally inside `node.width` and the block
 * is aligned vertically inside `node.height` (for fixed boxes).
 */
export function layoutText(node: SceneNode): TextLayout {
  const style: TextStyleProps = { ...DEFAULT_TEXT_STYLE, ...(node.textStyle ?? {}) };
  const text = applyTextCase(node.characters ?? '', style.textCase);
  const mode = node.textAutoResize ?? 'width';
  const lh = lineHeightPx(style);
  const paragraphs = text.split(/\r\n|\r|\n/);
  const raw: string[] = [];
  for (const p of paragraphs) {
    if (mode === 'width') raw.push(p);
    else raw.push(...wrapParagraph(p, style, Math.max(1, node.width)));
  }
  const widths = raw.map((l) => measureRun(l, style));
  const natural = widths.reduce((a, b) => Math.max(a, b), 0);
  const boxW = mode === 'width' ? natural : node.width;
  const height = raw.length * lh;
  let top = 0;
  if (mode === 'none') {
    if (style.verticalAlign === 'middle') top = (node.height - height) / 2;
    else if (style.verticalAlign === 'bottom') top = node.height - height;
  }
  const base = baselineOffset(style);
  const lines = raw.map((t, i) => {
    const w = widths[i];
    let x = 0;
    if (style.textAlign === 'center') x = (boxW - w) / 2;
    else if (style.textAlign === 'right') x = boxW - w;
    return { text: t, x, y: top + i * lh + base, width: w };
  });
  return { lines, width: natural, height };
}

/** Size a text node should have after an edit, given its auto-resize mode. Null = unchanged. */
export function autoSizeText(node: SceneNode): { width: number; height: number } | null {
  const mode = node.textAutoResize ?? 'width';
  if (mode === 'none') return null;
  const l = layoutText(node);
  const style = { ...DEFAULT_TEXT_STYLE, ...(node.textStyle ?? {}) };
  const h = Math.max(l.height, lineHeightPx(style));
  if (mode === 'width') return { width: Math.ceil(l.width * 100) / 100 || 1, height: h };
  return { width: node.width, height: h };
}
