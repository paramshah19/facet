// Editor chrome drawn over the scene in screen space: hover/selection outlines, handles, frame
// labels, marquee, snap guides, size labels, pen preview, pixel grid.
import {
  FRAME_LIKE_TYPES,
  apply,
  multiply,
  type FacetDoc,
  type Matrix,
  type Point,
  type Rect,
  type SceneNode,
} from '@facet/shared';
import type { EditorState } from '../state/store';
import { viewMatrix } from './viewport';
import { buildOutline } from './shapes';
import { selectionBounds, topLevelIds } from './selection';
import type { SnapGuide, SpacingGuide } from './snapping';
import { HANDLES, type Handle } from './transform';
import type { PenAnchor } from './tools/penPath';

export interface OverlayColors {
  accent: string;
  snap: string;
  component: string;
  label: string;
  white: string;
}

export function readColors(): OverlayColors {
  const cs = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const v = (name: string, fallback: string) => cs?.getPropertyValue(name).trim() || fallback;
  return {
    accent: v('--selection', '#7c6cff'),
    snap: v('--snap-guide', '#ff4f79'),
    component: v('--component', '#b34fe0'),
    label: v('--text-muted', '#6b6a80'),
    white: '#ffffff',
  };
}

export interface OverlayState {
  marquee: Rect | null;
  guides: SnapGuide[];
  spacing: SpacingGuide[];
  liveLabel: { text: string; x: number; y: number } | null;
  pen: { anchors: PenAnchor[]; cursor: Point | null; closing: boolean } | null;
  pencil: Point[] | null;
  /** Hide handles while an interaction is in progress. */
  hideHandles: boolean;
}

export interface FrameLabel {
  id: string;
  rect: Rect; // screen space
}

export const HANDLE_SIZE = 8;

/** Screen-space corners of a node box: tl, tr, br, bl. */
export function nodeScreenCorners(doc: FacetDoc, n: SceneNode, view: Matrix): Point[] {
  const m = multiply(view, doc.getWorldMatrix(n.id));
  return [
    apply(m, { x: 0, y: 0 }),
    apply(m, { x: n.width, y: 0 }),
    apply(m, { x: n.width, y: n.height }),
    apply(m, { x: 0, y: n.height }),
  ];
}

/** Handle positions (screen) for a quad tl,tr,br,bl. */
export function handlePositions(q: Point[]): Record<Handle, Point> {
  const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  return {
    nw: q[0],
    n: mid(q[0], q[1]),
    ne: q[1],
    e: mid(q[1], q[2]),
    se: q[2],
    s: mid(q[2], q[3]),
    sw: q[3],
    w: mid(q[3], q[0]),
  };
}

/** The selection frame: one rotated node box, or the axis-aligned union for multi-selection. */
export function selectionQuad(doc: FacetDoc, s: EditorState): { quad: Point[]; single: SceneNode | null } | null {
  const ids = topLevelIds(doc, s.selection);
  if (!ids.length) return null;
  const view = viewMatrix(s.viewport);
  if (ids.length === 1) {
    const n = doc.getNode(ids[0])!;
    return { quad: nodeScreenCorners(doc, n, view), single: n };
  }
  const b = selectionBounds(doc, ids);
  if (!b) return null;
  const tl = apply(view, { x: b.x, y: b.y });
  const br = apply(view, { x: b.x + b.width, y: b.y + b.height });
  return { quad: [tl, { x: br.x, y: tl.y }, br, { x: tl.x, y: br.y }], single: null };
}

function outlineNode(ctx: CanvasRenderingContext2D, doc: FacetDoc, n: SceneNode, view: Matrix, width: number): void {
  const m = multiply(view, doc.getWorldMatrix(n.id));
  ctx.save();
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  ctx.beginPath();
  if (n.type === 'text' || n.type === 'group' || FRAME_LIKE_TYPES.has(n.type)) ctx.rect(0, 0, n.width, n.height);
  else buildOutline(ctx, n);
  ctx.restore();
  ctx.lineWidth = width;
  ctx.stroke();
}

function pill(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, bg: string, fg: string): void {
  ctx.font = '500 11px Inter, system-ui, sans-serif';
  const w = ctx.measureText(text).width + 10;
  const h = 18;
  const x = Math.round(cx - w / 2);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, Math.round(y), w, h, 4);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, x + w / 2, Math.round(y) + h / 2 + 0.5);
  ctx.textAlign = 'left';
}

const fmtNum = (v: number) => String(Math.round(v * 100) / 100);

/** Draws all editor chrome. `ctx` must be scaled to CSS px. Returns frame label rects. */
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  doc: FacetDoc,
  s: EditorState,
  o: OverlayState,
  colors: OverlayColors,
  size: { width: number; height: number },
): FrameLabel[] {
  const view = viewMatrix(s.viewport);
  const z = s.viewport.zoom;
  const labels: FrameLabel[] = [];
  if (!s.pageId) return labels;

  // pixel grid
  if (s.showPixelGrid && z >= 8) {
    ctx.save();
    ctx.strokeStyle = 'rgba(120,120,140,0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const x0 = Math.floor(-s.viewport.x / z);
    const y0 = Math.floor(-s.viewport.y / z);
    for (let x = x0; x * z + s.viewport.x < size.width; x++) {
      const sx = Math.round(x * z + s.viewport.x) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, size.height);
    }
    for (let y = y0; y * z + s.viewport.y < size.height; y++) {
      const sy = Math.round(y * z + s.viewport.y) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(size.width, sy);
    }
    ctx.stroke();
    ctx.restore();
  }

  // frame labels (top-level frames)
  const selected = new Set(s.selection);
  ctx.font = '500 11px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'alphabetic';
  for (const n of doc.getChildren(s.pageId)) {
    if (!FRAME_LIKE_TYPES.has(n.type) || !n.visible) continue;
    const q = nodeScreenCorners(doc, n, view);
    const minX = Math.min(...q.map((p) => p.x));
    const minY = Math.min(...q.map((p) => p.y));
    const maxX = Math.max(...q.map((p) => p.x));
    if (maxX < 0 || minX > size.width || minY < -20 || minY > size.height + 20) continue;
    const maxW = Math.max(0, maxX - minX);
    let text = n.name;
    let tw = ctx.measureText(text).width;
    if (tw > maxW && maxW > 20) {
      while (text.length > 1 && ctx.measureText(text + '…').width > maxW) text = text.slice(0, -1);
      text += '…';
      tw = ctx.measureText(text).width;
    } else if (maxW <= 20) continue;
    const isComp = n.type === 'component' || n.type === 'instance';
    ctx.fillStyle = selected.has(n.id) || s.hoverId === n.id ? colors.accent : isComp ? colors.component : colors.label;
    ctx.fillText(text, minX, minY - 6);
    labels.push({ id: n.id, rect: { x: minX, y: minY - 20, width: Math.max(tw, 8), height: 16 } });
  }

  // hover
  ctx.strokeStyle = colors.accent;
  if (s.hoverId && !selected.has(s.hoverId) && !o.marquee) {
    const n = doc.getNode(s.hoverId);
    if (n && n.type !== 'page') {
      ctx.strokeStyle = n.type === 'component' || n.type === 'instance' ? colors.component : colors.accent;
      outlineNode(ctx, doc, n, view, 1.5);
    }
  }

  // selection outlines
  const sel = topLevelIds(doc, s.selection);
  for (const id of sel) {
    const n = doc.getNode(id);
    if (!n || n.type === 'connector') continue; // board: connectors draw their own handles
    ctx.strokeStyle = n.type === 'component' || n.type === 'instance' ? colors.component : colors.accent;
    outlineNode(ctx, doc, n, view, 1);
  }

  const sq = selectionQuad(doc, s);
  if (sq && !s.editingTextId && sq.single?.type !== 'connector') {
    const { quad, single } = sq;
    ctx.strokeStyle = single && (single.type === 'component' || single.type === 'instance') ? colors.component : colors.accent;
    ctx.lineWidth = 1;
    ctx.beginPath();
    quad.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    if (single?.type !== 'line') ctx.stroke();
    if (!o.hideHandles && !s.readOnly) {
      const hs = HANDLE_SIZE;
      const drawHandle = (p: Point) => {
        ctx.beginPath();
        ctx.rect(Math.round(p.x - hs / 2) + 0.5, Math.round(p.y - hs / 2) + 0.5, hs - 1, hs - 1);
        ctx.fillStyle = colors.white;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.stroke();
      };
      if (single?.type === 'line') {
        drawHandle(quad[0]);
        drawHandle(quad[1]);
      } else {
        const hp = handlePositions(quad);
        const w = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y);
        const h = Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y);
        for (const hd of HANDLES) {
          if (hd.length === 1 && s.boardMode) continue; // FigJam shows corner handles only
          if (hd.length === 1) {
            if ((hd === 'n' || hd === 's') && w < 30) continue;
            if ((hd === 'e' || hd === 'w') && h < 30) continue;
            if (w < 30 || h < 30) continue;
          }
          drawHandle(hp[hd]);
        }
      }
    }
    // size label
    const b = selectionBounds(doc, sel);
    if (b && !o.hideHandles && !s.boardMode) {
      const maxY = Math.max(...quad.map((p) => p.y));
      const cx = quad.reduce((a, p) => a + p.x, 0) / 4;
      const w = single ? single.width : b.width;
      const h = single ? single.height : b.height;
      const text = single?.type === 'line' ? fmtNum(w) : `${fmtNum(w)} × ${fmtNum(h)}`;
      const bg = single && (single.type === 'component' || single.type === 'instance') ? colors.component : colors.accent;
      pill(ctx, text, cx, maxY + 8, bg, colors.white);
    }
  }

  // marquee
  if (o.marquee) {
    const a = apply(view, { x: o.marquee.x, y: o.marquee.y });
    ctx.fillStyle = 'rgba(124,108,255,0.08)';
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1;
    ctx.fillRect(a.x, a.y, o.marquee.width * z, o.marquee.height * z);
    ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(o.marquee.width * z), Math.round(o.marquee.height * z));
  }

  // snap guides
  ctx.strokeStyle = colors.snap;
  ctx.fillStyle = colors.snap;
  ctx.lineWidth = 1;
  for (const g of o.guides) {
    ctx.beginPath();
    if (g.axis === 'x') {
      const x = Math.round(g.pos * z + s.viewport.x) + 0.5;
      ctx.moveTo(x, g.from * z + s.viewport.y);
      ctx.lineTo(x, g.to * z + s.viewport.y);
    } else {
      const y = Math.round(g.pos * z + s.viewport.y) + 0.5;
      ctx.moveTo(g.from * z + s.viewport.x, y);
      ctx.lineTo(g.to * z + s.viewport.x, y);
    }
    ctx.stroke();
  }
  for (const sg of o.spacing) {
    for (const gap of sg.gaps) {
      ctx.beginPath();
      if (sg.axis === 'x') {
        const y = Math.round(gap.cross * z + s.viewport.y) + 0.5;
        const x1 = gap.a * z + s.viewport.x;
        const x2 = gap.b * z + s.viewport.x;
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.moveTo(x1, y - 4);
        ctx.lineTo(x1, y + 4);
        ctx.moveTo(x2, y - 4);
        ctx.lineTo(x2, y + 4);
        ctx.stroke();
        pill(ctx, fmtNum(gap.b - gap.a), (x1 + x2) / 2, y + 4, colors.snap, colors.white);
      } else {
        const x = Math.round(gap.cross * z + s.viewport.x) + 0.5;
        const y1 = gap.a * z + s.viewport.y;
        const y2 = gap.b * z + s.viewport.y;
        ctx.moveTo(x, y1);
        ctx.lineTo(x, y2);
        ctx.moveTo(x - 4, y1);
        ctx.lineTo(x + 4, y1);
        ctx.moveTo(x - 4, y2);
        ctx.lineTo(x + 4, y2);
        ctx.stroke();
        pill(ctx, fmtNum(gap.b - gap.a), x + 22, (y1 + y2) / 2 - 9, colors.snap, colors.white);
      }
    }
  }

  // pen preview
  if (o.pen && o.pen.anchors.length) {
    const toS = (p: Point) => apply(view, p);
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const A = o.pen.anchors;
    const s0 = toS(A[0]);
    ctx.moveTo(s0.x, s0.y);
    for (let i = 1; i < A.length; i++) {
      const a = A[i - 1];
      const b = A[i];
      const c1 = toS(a.out ?? a);
      const c2 = toS(b.out ? { x: 2 * b.x - b.out.x, y: 2 * b.y - b.out.y } : b);
      const e = toS(b);
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, e.x, e.y);
    }
    if (o.pen.cursor) {
      const last = A[A.length - 1];
      const c1 = toS(last.out ?? last);
      const e = toS(o.pen.cursor);
      ctx.bezierCurveTo(c1.x, c1.y, e.x, e.y, e.x, e.y);
    }
    ctx.stroke();
    for (const a of A) {
      const p = toS(a);
      if (a.out) {
        const h1 = toS(a.out);
        const h2 = toS({ x: 2 * a.x - a.out.x, y: 2 * a.y - a.out.y });
        ctx.beginPath();
        ctx.moveTo(h2.x, h2.y);
        ctx.lineTo(h1.x, h1.y);
        ctx.lineWidth = 1;
        ctx.stroke();
        for (const h of [h1, h2]) {
          ctx.beginPath();
          ctx.arc(h.x, h.y, 3, 0, Math.PI * 2);
          ctx.fillStyle = colors.white;
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.beginPath();
      ctx.rect(p.x - 3.5, p.y - 3.5, 7, 7);
      ctx.fillStyle = a === A[0] && o.pen.closing ? colors.accent : colors.white;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  if (o.pencil && o.pencil.length > 1) {
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    o.pencil.forEach((p, i) => {
      const q = apply(view, p);
      if (i) ctx.lineTo(q.x, q.y);
      else ctx.moveTo(q.x, q.y);
    });
    ctx.stroke();
  }

  if (o.liveLabel) pill(ctx, o.liveLabel.text, o.liveLabel.x, o.liveLabel.y, colors.accent, colors.white);
  return labels;
}
