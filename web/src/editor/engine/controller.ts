// Canvas controller: owns the <canvas>, the render loop and every pointer gesture (select, move,
// marquee, resize, rotate, draw, pen, pencil, text, pan, zoom). Document edits go through FacetDoc.
import {
  FRAME_LIKE_TYPES,
  apply,
  invert,
  localMatrix,
  multiply,
  scale as scaleM,
  rectContains,
  type FacetDoc,
  type Matrix,
  type NodeType,
  type Point,
  type Rect,
  type SceneNode,
} from '@facet/shared';
import { editor, useEditor, type EditorState, type Tool, type Viewport } from '../state/store';
import { renderScene, invalidateTextLayouts } from './render';
import { BOARD_INK_DARK } from '../../board/engine/draw';
import { onImageLoaded } from './images';
import { clearTextCache } from './text';
import { screenToPage, viewMatrix, visibleRect, wheelZoomFactor, zoomAt, clampZoom } from './viewport';
import { hitChain, hitTest } from './hitTest';
import { marqueeSelect, nodeBounds, resolveClickTarget, selectionBounds, topLevelIds, isArtboard } from './selection';
import {
  angleDeg,
  applyWorldTransform,
  constraintPatches,
  deltaToParent,
  handleDir,
  rectToRectMatrix,
  reparentKeepWorld,
  resizeBox,
  resizeRect,
  rotationAbout,
  snapAngle,
  snapshotItems,
  transformFromWorld,
  type Box,
  type Handle,
  type NodePatch,
  type TransformItem,
} from './transform';
import { snapRect, snapValue, snapCandidates, type SnapGuide, type SpacingGuide } from './snapping';
import { drawOverlay, handlePositions, readColors, selectionQuad, HANDLE_SIZE, type FrameLabel, type OverlayColors } from './overlay';
import { duplicateNodes, frameAt, placeImage, pickAndPlaceImages, pruneSelection, step } from './actions';
import { createInstance } from '../components/components';
import { isAutoLayoutFrame, isFlowChild, reorderTarget } from '../layout/autoLayout';
import { penToVector, pencilToVector, type PenAnchor } from './tools/penPath';

/** Drag type used by the Assets panel for components. */
const COMPONENT_MIME = 'application/x-facet-component';
const DRAG_THRESHOLD = 3;
const SNAP_PX = 6;

type Gesture =
  | { kind: 'pan'; startScreen: Point; startVp: Viewport }
  | {
      kind: 'press';
      startScreen: Point;
      startPage: Point;
      /** What a click (no drag) does on pointer up. */
      onClick: (() => void) | null;
      /** What a drag turns into. */
      dragAs: 'move' | 'marquee';
      marqueeContainer: string | null;
      additive: boolean;
      deep: boolean;
    }
  | {
      kind: 'move';
      startPage: Point;
      items: { id: string; x: number; y: number; parentWorld: Matrix }[];
      bounds: Rect;
      targets: Rect[];
    }
  | { kind: 'marquee'; startPage: Point; base: string[]; containerId: string | null; deep: boolean }
  | {
      kind: 'resize';
      handle: Handle;
      startPage: Point;
      mode: 'single' | 'multi';
      box: Box;
      node: SceneNode | null;
      parentWorld: Matrix;
      items: TransformItem[];
      children: SceneNode[];
      bounds: Rect;
      targets: Rect[];
      axisAligned: boolean;
      scaleTool: boolean;
      grabOffset: Point;
    }
  | { kind: 'line-end'; end: 0 | 1; node: SceneNode; parentWorld: Matrix; p0: Point; p1: Point }
  | { kind: 'rotate'; center: Point; startAngle: number; items: TransformItem[]; baseRotation: number; single: boolean }
  | { kind: 'draw'; tool: Tool; startPage: Point; parentId: string; nodeId: string | null; startScreen: Point }
  | { kind: 'text'; startPage: Point; startScreen: Point; parentId: string; current: Point }
  | { kind: 'pencil'; parentId: string; points: Point[] }
  | { kind: 'pen-handle'; index: number; startScreen: Point };

const SHAPE_TOOLS: Partial<Record<Tool, NodeType>> = {
  frame: 'frame',
  rectangle: 'rectangle',
  ellipse: 'ellipse',
  line: 'line',
  arrow: 'line',
  polygon: 'polygon',
  star: 'star',
};

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><path d="M4 9a6 6 0 0 1 11-3.3M16 11a6 6 0 0 1-11 3.3" fill="none" stroke="white" stroke-width="3.5" stroke-linecap="round"/><path d="M4 9a6 6 0 0 1 11-3.3M16 11a6 6 0 0 1-11 3.3" fill="none" stroke="black" stroke-width="1.5" stroke-linecap="round"/><path d="M15.5 2.5v3.5H12M4.5 17.5V14H8" fill="none" stroke="black" stroke-width="1.5"/></svg>',
)}") 10 10, crosshair`;

export class CanvasController {
  readonly canvas: HTMLCanvasElement;
  readonly host: HTMLElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private size = { width: 1, height: 1 };
  private raf = 0;
  private disposers: (() => void)[] = [];
  private colors: OverlayColors;
  private gesture: Gesture | null = null;
  private pointerId: number | null = null;
  private spaceDown = false;
  private lastPointer: Point = { x: 0, y: 0 };
  private labels: FrameLabel[] = [];
  private guides: SnapGuide[] = [];
  private spacing: SpacingGuide[] = [];
  private marquee: Rect | null = null;
  /** Auto-layout drop indicator in page space. */
  private insertion: { a: Point; b: Point } | null = null;
  private liveLabel: { text: string; x: number; y: number } | null = null;
  private pen: { parentId: string; anchors: PenAnchor[]; cursor: Point | null; closing: boolean } | null = null;
  private savedCaptureTimeout: number | null = null;
  /** Board hooks (board engine): paint a custom page background / extra overlay in the same frame. */
  backgroundPainter: ((ctx: CanvasRenderingContext2D, s: EditorState, size: { width: number; height: number }, dpr: number) => void) | null = null;
  overlayPainter: ((ctx: CanvasRenderingContext2D, s: EditorState, size: { width: number; height: number }) => void) | null = null;

  constructor(canvas: HTMLCanvasElement, host: HTMLElement) {
    this.canvas = canvas;
    this.host = host;
    this.ctx = canvas.getContext('2d')!;
    this.colors = readColors();
  }

  // ------------------------------------------------------------------ lifecycle

  start(): void {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window | Document, type: K | string, fn: (e: never) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => el.removeEventListener(type, fn as EventListener, opts));
    };
    on(c, 'pointerdown', (e: PointerEvent) => this.onPointerDown(e));
    on(c, 'pointermove', (e: PointerEvent) => this.onPointerMove(e));
    on(c, 'pointerup', (e: PointerEvent) => this.onPointerUp(e));
    on(c, 'pointercancel', (e: PointerEvent) => this.onPointerUp(e, true));
    on(c, 'pointerleave', () => {
      if (!this.gesture && editor.get().hoverId) editor.get().setHover(null);
    });
    on(c, 'wheel', (e: WheelEvent) => this.onWheel(e), { passive: false });
    on(c, 'contextmenu', (e: MouseEvent) => this.onContextMenu(e));
    on(c, 'dblclick', (e: MouseEvent) => this.onDoubleClick(e));
    on(this.host, 'dragover', (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files') || e.dataTransfer?.types.includes(COMPONENT_MIME)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    on(this.host, 'drop', (e: DragEvent) => this.onDrop(e));
    on(window, 'keydown', (e: KeyboardEvent) => this.onKeyDown(e));
    on(window, 'keyup', (e: KeyboardEvent) => this.onKeyUp(e));
    on(window, 'blur', () => {
      this.spaceDown = false;
      this.updateCursor();
    });
    // gesture-blocking for Safari pinch
    on(c, 'gesturestart', (e: Event) => e.preventDefault());

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.host);
    this.disposers.push(() => ro.disconnect());
    this.resize();

    let docUnsub: (() => void) | null = null;
    const bindDoc = (doc: FacetDoc | null) => {
      docUnsub?.();
      docUnsub = doc
        ? doc.subscribe(() => {
            pruneSelection();
            this.requestRender();
          })
        : null;
    };
    bindDoc(editor.get().doc);
    this.disposers.push(() => docUnsub?.());
    this.disposers.push(
      useEditor.subscribe((s, prev) => {
        if (s.doc !== prev.doc) bindDoc(s.doc);
        if (s.tool !== prev.tool) this.onToolChange(s.tool, prev.tool);
        this.requestRender();
        if (s.tool !== prev.tool || s.selection !== prev.selection) this.updateCursor();
      }),
    );
    this.disposers.push(onImageLoaded(() => this.requestRender()));
    if (document.fonts) {
      const onFonts = () => {
        clearTextCache();
        invalidateTextLayouts();
        this.requestRender();
      };
      document.fonts.addEventListener('loadingdone', onFonts);
      void document.fonts.ready.then(onFonts);
      this.disposers.push(() => document.fonts.removeEventListener('loadingdone', onFonts));
    }
    // theme changes alter chrome colours
    const mo = new MutationObserver(() => {
      this.colors = readColors();
      this.requestRender();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
    this.disposers.push(() => mo.disconnect());
    this.requestRender();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.disposers.forEach((d) => d());
    this.disposers = [];
  }

  private resize(): void {
    const r = this.host.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    this.dpr = dpr;
    this.size = { width: w, height: h };
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    const s = editor.get();
    if (s.canvasSize.width !== w || s.canvasSize.height !== h) s.set({ canvasSize: { width: w, height: h } });
    this.renderNow();
  }

  requestRender(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.renderNow();
    });
  }

  private renderNow(): void {
    const s = editor.get();
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const doc = s.doc;
    const page = doc && s.pageId ? doc.getNode(s.pageId) : null;
    ctx.fillStyle = page?.backgroundColor ?? '#f5f5f5';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.backgroundPainter?.(ctx, s, this.size, this.dpr);
    if (!doc || !page) return;
    renderScene(ctx, doc, [page.id], {
      matrix: viewMatrix(s.viewport),
      pixelRatio: this.dpr,
      cullRect: visibleRect(s.viewport, this.size.width, this.size.height),
      hideTextIds: s.editingTextId ? new Set([s.editingTextId]) : undefined,
      inkColor: s.boardMode && document.documentElement.dataset.theme === 'dark' ? BOARD_INK_DARK : null,
    });
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const g = this.gesture;
    this.labels = drawOverlay(
      ctx,
      doc,
      s,
      {
        marquee: this.marquee,
        guides: this.guides,
        spacing: this.spacing,
        liveLabel: this.liveLabel,
        pen: this.pen,
        pencil: g?.kind === 'pencil' ? g.points : null,
        hideHandles: !!g && (g.kind === 'move' || g.kind === 'rotate' || g.kind === 'marquee'),
      },
      this.colors,
      this.size,
    );
    this.overlayPainter?.(ctx, s, this.size);
    if (this.insertion) {
      const m = viewMatrix(s.viewport);
      const a = apply(m, this.insertion.a);
      const b = apply(m, this.insertion.b);
      ctx.strokeStyle = this.colors.accent;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  /** Where a dragged flow child of an auto-layout frame will land (page-space line), or null. */
  private computeInsertion(doc: FacetDoc, ids: string[]): void {
    this.insertion = null;
    if (ids.length !== 1) return;
    const child = doc.getNode(ids[0]);
    const frame = child?.parentId ? doc.getNode(child.parentId) : undefined;
    if (!child || !frame || !isAutoLayoutFrame(frame) || !isFlowChild(child)) return;
    const horiz = frame.layout!.mode === 'horizontal';
    const flow = doc.getChildIds(frame.id).filter((id) => id !== child.id && isFlowChild(doc.getNode(id)!));
    if (!flow.length) return;
    const target = reorderTarget(doc, child.id);
    const beforeId = target ? target.beforeId : undefined;
    // current slot: keep the existing order when nothing needs to change
    const all = doc.getChildIds(frame.id);
    const own = all.indexOf(child.id);
    const nextFlow = all.slice(own + 1).find((id) => id !== child.id && isFlowChild(doc.getNode(id)!)) ?? null;
    const before = beforeId === undefined ? nextFlow : beforeId;
    const fb = nodeBounds(doc, frame.id);
    if (!fb) return;
    const edge = (id: string, lead: boolean) => {
      const b = nodeBounds(doc, id)!;
      return horiz ? (lead ? b.x : b.x + b.width) : lead ? b.y : b.y + b.height;
    };
    const pos = before ? edge(before, true) : edge(flow[flow.length - 1], false);
    this.insertion = horiz
      ? { a: { x: pos, y: fb.y + 4 }, b: { x: pos, y: fb.y + fb.height - 4 } }
      : { a: { x: fb.x + 4, y: pos }, b: { x: fb.x + fb.width - 4, y: pos } };
  }

  // ------------------------------------------------------------------ helpers

  private screenPoint(e: { clientX: number; clientY: number }): Point {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private pagePoint(screen: Point): Point {
    return screenToPage(editor.get().viewport, screen);
  }

  private snapPx(p: Point): Point {
    return editor.get().snapToPixel ? { x: Math.round(p.x), y: Math.round(p.y) } : p;
  }

  private beginGesture(doc: FacetDoc): void {
    doc.stopCapturing();
    if (this.savedCaptureTimeout === null) {
      this.savedCaptureTimeout = doc.undoManager.captureTimeout;
      // one undo step per gesture, however long the user pauses mid-drag
      doc.undoManager.captureTimeout = 1e9;
    }
  }

  private endGesture(doc: FacetDoc | null): void {
    if (doc && this.savedCaptureTimeout !== null) {
      doc.undoManager.captureTimeout = this.savedCaptureTimeout;
      doc.stopCapturing();
    }
    this.savedCaptureTimeout = null;
  }

  private canEdit(): boolean {
    const s = editor.get();
    return !!s.doc && !s.readOnly;
  }

  /** Which handle (if any) is under a screen point. */
  private handleAt(screen: Point): { kind: 'resize'; handle: Handle } | { kind: 'rotate'; handle: Handle } | { kind: 'line'; end: 0 | 1 } | null {
    const s = editor.get();
    const doc = s.doc;
    if (!doc || s.readOnly || !s.selection.length || s.editingTextId) return null;
    if (s.tool !== 'move' && s.tool !== 'scale') return null;
    const sq = selectionQuad(doc, s);
    if (!sq) return null;
    const { quad, single } = sq;
    if (single?.locked) return null;
    if (single?.type === 'line') {
      for (const end of [0, 1] as const) if (Math.hypot(screen.x - quad[end].x, screen.y - quad[end].y) <= HANDLE_SIZE) return { kind: 'line', end };
      return null;
    }
    const hp = handlePositions(quad);
    const r = HANDLE_SIZE * 0.75 + 1;
    for (const h of ['nw', 'ne', 'se', 'sw'] as Handle[]) {
      if (Math.hypot(screen.x - hp[h].x, screen.y - hp[h].y) <= r) return { kind: 'resize', handle: h };
    }
    // edges: anywhere along the side
    const edges: [Handle, Point, Point][] = [
      ['n', quad[0], quad[1]],
      ['e', quad[1], quad[2]],
      ['s', quad[2], quad[3]],
      ['w', quad[3], quad[0]],
    ];
    for (const [h, a, b] of edges) {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 2 * r) continue;
      const t = ((screen.x - a.x) * (b.x - a.x) + (screen.y - a.y) * (b.y - a.y)) / (len * len);
      if (t < 0.1 || t > 0.9) continue;
      const px = a.x + t * (b.x - a.x);
      const py = a.y + t * (b.y - a.y);
      if (Math.hypot(screen.x - px, screen.y - py) <= 4) return { kind: 'resize', handle: h };
    }
    // rotation zones just outside the corners
    const inside = pointInQuad(screen, quad);
    if (!inside) {
      for (const h of ['nw', 'ne', 'se', 'sw'] as Handle[]) {
        const d = Math.hypot(screen.x - hp[h].x, screen.y - hp[h].y);
        if (d > r && d <= 22) return { kind: 'rotate', handle: h };
      }
    }
    return null;
  }

  private resizeCursor(handle: Handle): string {
    const s = editor.get();
    const doc = s.doc!;
    const sq = selectionQuad(doc, s);
    let base = { n: 90, s: 90, e: 0, w: 0, ne: 135, sw: 135, nw: 45, se: 45 }[handle];
    if (sq?.single) {
      const q = sq.quad;
      base += (Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x) * 180) / Math.PI;
    }
    const a = ((base % 180) + 180) % 180;
    if (a < 22.5 || a >= 157.5) return 'ew-resize';
    if (a < 67.5) return 'nwse-resize';
    if (a < 112.5) return 'ns-resize';
    return 'nesw-resize';
  }

  private updateCursor(screen?: Point): void {
    const s = editor.get();
    const g = this.gesture;
    let cursor = 'default';
    if (g?.kind === 'pan' || (this.spaceDown && !g)) cursor = g?.kind === 'pan' ? 'grabbing' : 'grab';
    else if (s.tool === 'hand') cursor = g ? 'grabbing' : 'grab';
    else if (g?.kind === 'resize') cursor = this.resizeCursor(g.handle);
    else if (g?.kind === 'rotate') cursor = ROTATE_CURSOR;
    else if (s.tool === 'text') cursor = 'text';
    else if (s.tool in SHAPE_TOOLS || s.tool === 'pen' || s.tool === 'pencil' || s.tool === 'image') cursor = 'crosshair';
    else if (s.tool === 'comment') cursor = 'default';
    else if (screen) {
      const h = this.handleAt(screen);
      if (h?.kind === 'resize') cursor = this.resizeCursor(h.handle);
      else if (h?.kind === 'rotate') cursor = ROTATE_CURSOR;
      else if (h?.kind === 'line') cursor = 'move';
    }
    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
  }

  private onToolChange(tool: Tool, prev: Tool): void {
    if (prev === 'pen' && this.pen) this.finishPen(false);
    if (tool === 'image' && !editor.get().readOnly) {
      pickAndPlaceImages();
      editor.get().setTool('move');
    }
  }

  private afterCreate(id: string): void {
    const s = editor.get();
    s.set({ selection: [id], hoverId: null });
    if (!s.toolLocked) s.setTool('move');
  }

  /** Snap targets for moving/resizing: siblings + the parent frame, as page rects. */
  private snapTargets(doc: FacetDoc, moving: readonly string[]): Rect[] {
    const s = editor.get();
    if (!s.snapToObjects || !s.pageId) return [];
    const exclude = new Set(moving);
    const parents = new Set(moving.map((id) => doc.getNode(id)?.parentId).filter(Boolean) as string[]);
    const view = visibleRect(s.viewport, this.size.width, this.size.height);
    const out: Rect[] = [];
    for (const pid of parents) {
      const parent = doc.getNode(pid);
      if (parent && parent.type !== 'page' && parent.type !== 'document') {
        const b = nodeBounds(doc, pid);
        if (b) out.push(b);
      }
      for (const k of doc.getChildren(pid)) {
        if (exclude.has(k.id) || !k.visible) continue;
        const b = nodeBounds(doc, k.id);
        if (!b) continue;
        if (pid === s.pageId && (b.x > view.x + view.width || b.y > view.y + view.height || b.x + b.width < view.x || b.y + b.height < view.y))
          continue;
        out.push(b);
        if (out.length > 600) return out;
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ pointer

  private onPointerDown(e: PointerEvent): void {
    const s = editor.get();
    const doc = s.doc;
    if (!doc || !s.pageId) return;
    if (s.contextMenu) s.set({ contextMenu: null });
    const screen = this.screenPoint(e);
    const page = this.pagePoint(screen);
    this.lastPointer = screen;

    // finish inline text editing on click-away (textarea blur handles the commit)
    if (s.editingTextId) {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }

    if (e.button === 1 || (e.button === 0 && (this.spaceDown || s.tool === 'hand'))) {
      e.preventDefault();
      this.capture(e);
      this.gesture = { kind: 'pan', startScreen: screen, startVp: { ...s.viewport } };
      this.updateCursor();
      return;
    }
    if (e.button !== 0) return;
    if (s.tool === 'comment') return; // handled by the collaboration overlay

    const editable = this.canEdit();
    if (editable && (s.tool in SHAPE_TOOLS || s.tool === 'pen' || s.tool === 'pencil' || s.tool === 'text')) {
      this.capture(e);
      this.startToolGesture(doc, s, e, screen, page);
      return;
    }
    if (s.tool !== 'move' && s.tool !== 'scale') return;
    this.capture(e);

    // handles first
    const h = editable ? this.handleAt(screen) : null;
    if (h) {
      this.beginGesture(doc);
      if (h.kind === 'line') this.startLineEnd(doc, s, h.end);
      else if (h.kind === 'resize') this.startResize(doc, s, h.handle, page, s.tool === 'scale');
      else this.startRotate(doc, s, page);
      this.updateCursor();
      return;
    }

    const additive = e.shiftKey;
    const deep = e.ctrlKey || e.metaKey;

    // frame title labels
    const label = this.labels.find((l) => screen.x >= l.rect.x && screen.x <= l.rect.x + l.rect.width && screen.y >= l.rect.y && screen.y <= l.rect.y + l.rect.height);
    if (label && !doc.getNode(label.id)?.locked) {
      this.selectForPress(label.id, additive);
      this.gesture = this.press(screen, page, null, 'move', null, additive, deep);
      return;
    }

    const chain = hitChain(doc, s.pageId, page, { tolerance: 4 / s.viewport.zoom });
    let target: string | null = null;
    if (chain) {
      target = deep ? chain[chain.length - 1] : resolveClickTarget(doc, chain, { selection: s.selection, focusId: s.focusContainerId });
    }
    const sel = s.selection;
    const selBounds = sel.length > 1 ? selectionBounds(doc, topLevelIds(doc, sel)) : null;
    const inSelBounds = !!selBounds && rectContains(selBounds, { x: page.x, y: page.y, width: 0, height: 0 });

    if (!target || (inSelBounds && !additive && !sel.includes(target) && !deep)) {
      if (inSelBounds && !additive) {
        // drag the current multi-selection by grabbing inside its bounds
        this.gesture = this.press(screen, page, target ? () => s.setSelection([target!]) : () => s.setSelection([]), 'move', null, false, deep);
        return;
      }
      if (!additive) s.set({ selection: [], focusContainerId: null });
      this.gesture = this.press(screen, page, null, 'marquee', s.focusContainerId, additive, deep);
      return;
    }

    const node = doc.getNode(target)!;
    // background of an artboard with children: drag = marquee inside it, click = select it
    if (
      !deep &&
      chain &&
      chain.length === 1 &&
      isArtboard(doc, node) &&
      doc.getChildIds(node.id).length > 0 &&
      !sel.includes(node.id)
    ) {
      this.gesture = this.press(
        screen,
        page,
        () => {
          if (additive) editor.get().setSelection([...editor.get().selection, node.id]);
          else editor.get().set({ selection: [node.id], focusContainerId: null });
        },
        'marquee',
        node.id,
        additive,
        false,
      );
      if (!additive) s.setSelection([]);
      return;
    }

    if (additive) {
      if (sel.includes(target)) {
        // toggle off on click, but allow dragging the selection
        this.gesture = this.press(screen, page, () => editor.get().setSelection(editor.get().selection.filter((x) => x !== target)), 'move', null, true, deep);
      } else {
        s.setSelection([...sel, target]);
        this.gesture = this.press(screen, page, null, 'move', null, true, deep);
      }
      return;
    }
    if (sel.includes(target)) {
      this.gesture = this.press(screen, page, sel.length > 1 ? () => editor.get().setSelection([target!]) : null, 'move', null, false, deep);
    } else {
      this.selectForPress(target, false);
      this.gesture = this.press(screen, page, null, 'move', null, false, deep);
    }
  }

  private selectForPress(id: string, additive: boolean): void {
    const s = editor.get();
    if (additive) {
      if (!s.selection.includes(id)) s.setSelection([...s.selection, id]);
    } else if (!s.selection.includes(id) || s.selection.length > 1) {
      const doc = s.doc!;
      const parent = doc.getParent(id);
      // leaving an entered container resets the scope
      const focus = s.focusContainerId && (doc.isAncestor(s.focusContainerId, id) || s.focusContainerId === parent?.id) ? s.focusContainerId : null;
      s.set({ selection: [id], focusContainerId: focus });
    }
  }

  private press(
    screen: Point,
    page: Point,
    onClick: (() => void) | null,
    dragAs: 'move' | 'marquee',
    marqueeContainer: string | null,
    additive: boolean,
    deep: boolean,
  ): Gesture {
    return { kind: 'press', startScreen: screen, startPage: page, onClick, dragAs, marqueeContainer, additive, deep };
  }

  private capture(e: PointerEvent): void {
    this.pointerId = e.pointerId;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events */
    }
  }

  private onPointerMove(e: PointerEvent): void {
    const s = editor.get();
    const doc = s.doc;
    const screen = this.screenPoint(e);
    this.lastPointer = screen;
    if (!doc || !s.pageId) return;
    const page = this.pagePoint(screen);
    const g = this.gesture;

    if (this.pen && !g) {
      let cur = page;
      const last = this.pen.anchors[this.pen.anchors.length - 1];
      if (e.shiftKey && last) cur = constrain45(last, cur);
      this.pen.cursor = this.snapPx(cur);
      const first = this.pen.anchors[0];
      const fs = first ? apply(viewMatrix(s.viewport), first) : null;
      this.pen.closing = !!fs && this.pen.anchors.length > 2 && Math.hypot(fs.x - screen.x, fs.y - screen.y) < 8;
      this.requestRender();
      return;
    }

    if (!g) {
      if (s.tool === 'move' || s.tool === 'scale') {
        const label = this.labels.find((l) => screen.x >= l.rect.x && screen.x <= l.rect.x + l.rect.width && screen.y >= l.rect.y && screen.y <= l.rect.y + l.rect.height);
        const hover = label
          ? label.id
          : this.handleAt(screen)
            ? null
            : hitTest(doc, s.pageId, page, {
                tolerance: 4 / s.viewport.zoom,
                selection: s.selection,
                focusId: s.focusContainerId,
                deep: e.ctrlKey || e.metaKey,
              });
        if (hover !== s.hoverId) s.setHover(hover);
      }
      this.updateCursor(screen);
      return;
    }

    switch (g.kind) {
      case 'pan': {
        s.setViewport({ x: g.startVp.x + screen.x - g.startScreen.x, y: g.startVp.y + screen.y - g.startScreen.y });
        return;
      }
      case 'press': {
        if (Math.hypot(screen.x - g.startScreen.x, screen.y - g.startScreen.y) < DRAG_THRESHOLD) return;
        if (g.dragAs === 'marquee') {
          this.gesture = { kind: 'marquee', startPage: g.startPage, base: g.additive ? [...s.selection] : [], containerId: g.marqueeContainer, deep: g.deep };
        } else {
          if (!this.canEdit()) {
            this.gesture = null;
            return;
          }
          this.startMove(doc, g.startPage, e.altKey);
        }
        this.onPointerMove(e);
        return;
      }
      case 'marquee': {
        const r = rectFrom(g.startPage, page);
        this.marquee = r;
        const ids = marqueeSelect(doc, s.pageId, r, { containerId: g.containerId, deep: g.deep });
        const next = g.base.length ? [...new Set([...g.base, ...ids])] : ids;
        if (!sameIds(next, s.selection)) s.setSelection(next);
        this.requestRender();
        return;
      }
      case 'move':
        this.updateMove(doc, s, g, page, e.shiftKey, e.ctrlKey || e.metaKey);
        return;
      case 'resize':
        this.updateResize(doc, s, g, page, e.shiftKey, e.altKey, e.ctrlKey || e.metaKey);
        return;
      case 'line-end': {
        let p = this.snapPx(page);
        const other = g.end === 0 ? g.p1 : g.p0;
        if (e.shiftKey) p = constrain45(other, p);
        const p0 = g.end === 0 ? p : g.p0;
        const p1 = g.end === 1 ? p : g.p1;
        doc.updateNode(g.node.id, lineFromPoints(p0, p1, g.parentWorld));
        this.liveLabel = { text: `${Math.round(Math.hypot(p1.x - p0.x, p1.y - p0.y) * 100) / 100}`, x: screen.x, y: screen.y + 20 };
        return;
      }
      case 'rotate':
        this.updateRotate(doc, g, page, e.shiftKey, screen);
        return;
      case 'draw':
        this.updateDraw(doc, s, g, page, screen, e.shiftKey, e.altKey);
        return;
      case 'text':
        g.current = page;
        return;
      case 'pencil': {
        const last = g.points[g.points.length - 1];
        if (Math.hypot(page.x - last.x, page.y - last.y) * s.viewport.zoom >= 1.5) {
          g.points.push(page);
          this.requestRender();
        }
        return;
      }
      case 'pen-handle': {
        if (!this.pen) return;
        if (Math.hypot(screen.x - g.startScreen.x, screen.y - g.startScreen.y) < DRAG_THRESHOLD) return;
        const a = this.pen.anchors[g.index];
        let out = page;
        if (e.shiftKey) out = constrain45(a, out);
        a.out = out;
        this.pen.cursor = null;
        this.requestRender();
        return;
      }
    }
  }

  private onPointerUp(e: PointerEvent, cancelled = false): void {
    const s = editor.get();
    const doc = s.doc;
    const g = this.gesture;
    if (this.pointerId !== null) {
      try {
        this.canvas.releasePointerCapture(this.pointerId);
      } catch {
        /* ignore */
      }
      this.pointerId = null;
    }
    this.gesture = null;
    this.marquee = null;
    this.guides = [];
    this.spacing = [];
    this.liveLabel = null;
    this.insertion = null;
    if (!doc || !g) {
      this.requestRender();
      return;
    }
    const page = this.pagePoint(this.screenPoint(e));
    switch (g.kind) {
      case 'press':
        if (!cancelled) g.onClick?.();
        break;
      case 'move':
        if (!cancelled) this.dropMove(doc, s, g, page);
        break;
      case 'draw':
        if (!cancelled) this.finishDraw(doc, s, g);
        break;
      case 'text':
        if (!cancelled) this.finishText(doc, s, g);
        break;
      case 'pencil':
        if (!cancelled) this.finishPencil(doc, g);
        break;
      case 'pen-handle':
        break;
    }
    this.endGesture(doc);
    this.updateCursor(this.screenPoint(e));
    this.requestRender();
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const s = editor.get();
    const screen = this.screenPoint(e);
    if (e.ctrlKey || e.metaKey) {
      const factor = wheelZoomFactor(e.deltaY, e.deltaMode);
      s.setViewport(zoomAt(s.viewport, clampZoom(s.viewport.zoom * factor), screen));
      return;
    }
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    let dx = e.deltaX * k;
    let dy = e.deltaY * k;
    if (e.shiftKey && !dx) {
      dx = dy;
      dy = 0;
    }
    s.setViewport({ x: s.viewport.x - dx, y: s.viewport.y - dy });
  }

  private onContextMenu(e: MouseEvent): void {
    e.preventDefault();
    const s = editor.get();
    const doc = s.doc;
    if (!doc || !s.pageId) return;
    const page = this.pagePoint(this.screenPoint(e));
    const hit = hitTest(doc, s.pageId, page, { selection: s.selection, focusId: s.focusContainerId, tolerance: 4 / s.viewport.zoom });
    if (hit && !s.selection.includes(hit)) s.setSelection([hit]);
    if (!hit && s.selection.length) {
      const b = selectionBounds(doc, s.selection);
      if (!b || !rectContains(b, { x: page.x, y: page.y, width: 0, height: 0 })) s.setSelection([]);
    }
    s.set({ contextMenu: { x: e.clientX, y: e.clientY } });
  }

  private onDoubleClick(e: MouseEvent): void {
    const s = editor.get();
    const doc = s.doc;
    if (!doc || !s.pageId) return;
    if (this.pen) {
      this.finishPen(false);
      return;
    }
    if (s.tool !== 'move' && s.tool !== 'scale') return;
    const page = this.pagePoint(this.screenPoint(e));
    const label = this.labels.find((l) => {
      const p = this.screenPoint(e);
      return p.x >= l.rect.x && p.x <= l.rect.x + l.rect.width && p.y >= l.rect.y && p.y <= l.rect.y + l.rect.height;
    });
    if (label) {
      s.set({ selection: [label.id], renamingId: label.id, leftTab: 'layers' });
      return;
    }
    const chain = hitChain(doc, s.pageId, page, { tolerance: 4 / s.viewport.zoom });
    if (!chain) return;
    const target = resolveClickTarget(doc, chain, { selection: s.selection.filter((id) => !chain.includes(id) || true), focusId: s.focusContainerId });
    const idx = chain.indexOf(target);
    const n = doc.getNode(target);
    if (!n) return;
    if (n.type === 'text') {
      if (!s.readOnly) s.set({ selection: [n.id], editingTextId: n.id });
      return;
    }
    if (idx >= 0 && idx < chain.length - 1) {
      // enter the container: select the next level down
      s.set({ selection: [chain[idx + 1]], focusContainerId: target });
      const next = doc.getNode(chain[idx + 1]);
      if (next?.type === 'text' && chain.length === idx + 2 && !s.readOnly) {
        // double-clicking text inside a group/frame directly edits it on the next double click
      }
      return;
    }
    if (n.type === 'vector' && !s.readOnly) s.setEditingVector(n.id);
  }

  private onDrop(e: DragEvent): void {
    const compId = e.dataTransfer?.getData(COMPONENT_MIME);
    if (compId) {
      const s = editor.get();
      const doc = s.doc;
      if (!doc || !s.pageId || !this.canEdit()) return;
      e.preventDefault();
      const at = this.pagePoint(this.screenPoint(e));
      const parentId = frameAt(doc, s.pageId, at) ?? s.pageId;
      const local = apply(invert(doc.getWorldMatrix(parentId)), at);
      const id = step(doc, () => createInstance(doc, compId, parentId, Math.round(local.x), Math.round(local.y)));
      if (id) s.set({ selection: [id], tool: 'move' });
      return;
    }
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length || !this.canEdit()) return;
    e.preventDefault();
    const page = this.pagePoint(this.screenPoint(e));
    let i = 0;
    for (const f of files) {
      void placeImage(f, { x: page.x + i * 24, y: page.y + i * 24 }).catch((err) => console.error('image upload failed', err));
      i++;
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (isTyping(e.target)) return;
    if (e.code === 'Space' && !e.repeat) {
      this.spaceDown = true;
      this.updateCursor();
      e.preventDefault();
    }
    if (this.pen && (e.key === 'Enter' || e.key === 'Escape')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.finishPen(false);
    }
    if (e.key === 'Escape' && this.gesture) {
      // cancel the current gesture
      const doc = editor.get().doc;
      if (doc && (this.gesture.kind === 'move' || this.gesture.kind === 'resize' || this.gesture.kind === 'rotate')) {
        this.endGesture(doc);
        doc.undo();
      }
      this.gesture = null;
      this.marquee = null;
      this.guides = [];
      this.spacing = [];
      this.liveLabel = null;
      this.insertion = null;
      e.stopImmediatePropagation();
      this.requestRender();
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    if (e.code === 'Space') {
      this.spaceDown = false;
      this.updateCursor();
    }
  }

  /** True while the pen tool has a path in progress (Esc/Enter belong to it). */
  hasPenPath(): boolean {
    return !!this.pen;
  }

  /** True while a pointer gesture or pen path is in progress. */
  isBusy(): boolean {
    return !!this.pen || !!this.gesture;
  }

  // ------------------------------------------------------------------ move

  private startMove(doc: FacetDoc, startPage: Point, duplicate: boolean): void {
    const s = editor.get();
    this.beginGesture(doc);
    let ids = topLevelIds(doc, s.selection).filter((id) => !doc.getNode(id)?.locked);
    if (!ids.length) {
      this.gesture = null;
      return;
    }
    if (duplicate) {
      ids = duplicateNodes(doc, ids);
      s.setSelection(ids);
    }
    const items = ids.map((id) => {
      const n = doc.getNode(id)!;
      return { id, x: n.x, y: n.y, parentWorld: doc.getWorldMatrix(n.parentId!) };
    });
    this.gesture = {
      kind: 'move',
      startPage,
      items,
      bounds: selectionBounds(doc, ids)!,
      targets: this.snapTargets(doc, ids),
    };
  }

  private updateMove(doc: FacetDoc, s: EditorState, g: Extract<Gesture, { kind: 'move' }>, page: Point, shift: boolean, noSnap: boolean): void {
    let d = { x: page.x - g.startPage.x, y: page.y - g.startPage.y };
    if (shift) {
      if (Math.abs(d.x) > Math.abs(d.y)) d.y = 0;
      else d.x = 0;
    }
    const moved = { ...g.bounds, x: g.bounds.x + d.x, y: g.bounds.y + d.y };
    this.guides = [];
    this.spacing = [];
    if (s.snapToObjects && !noSnap && g.targets.length) {
      const r = snapRect(moved, g.targets, SNAP_PX / s.viewport.zoom, { x: !shift || d.x !== 0, y: !shift || d.y !== 0 });
      d = { x: d.x + r.dx, y: d.y + r.dy };
      this.guides = r.guides;
      this.spacing = r.spacing;
    }
    if (s.snapToPixel) {
      d = { x: Math.round(g.bounds.x + d.x) - g.bounds.x, y: Math.round(g.bounds.y + d.y) - g.bounds.y };
      if (Math.abs(g.bounds.x - Math.round(g.bounds.x)) > 1e-6) d.x = Math.round(d.x);
      if (Math.abs(g.bounds.y - Math.round(g.bounds.y)) > 1e-6) d.y = Math.round(d.y);
    }
    doc.transact(() => {
      for (const it of g.items) {
        const l = deltaToParent(it.parentWorld, d);
        doc.updateNode(it.id, { x: round2(it.x + l.x), y: round2(it.y + l.y) });
      }
    });
    this.computeInsertion(doc, g.items.map((i) => i.id));
    this.requestRender();
  }

  private dropMove(doc: FacetDoc, s: EditorState, g: Extract<Gesture, { kind: 'move' }>, page: Point): void {
    if (!s.pageId) return;
    const pageId = s.pageId;
    const ids = g.items.map((i) => i.id);
    const exclude = new Set(ids);
    const target = frameAt(doc, s.pageId, page, exclude) ?? s.pageId;
    doc.transact(() => {
      for (const id of ids) {
        const n = doc.getNode(id);
        if (!n?.parentId) continue;
        const parent = doc.getNode(n.parentId);
        if (parent?.type === 'group') continue; // stays in its group
        // board: sections never nest and connectors stay on the page
        const dest = (n.type === 'connector' || n.type === 'section') && doc.getNode(target)?.type === 'section' ? pageId : target;
        if (n.type === 'connector' && n.parentId === pageId) continue;
        if (n.parentId === dest) continue;
        // only reparent when the node actually ends up over the new parent (or leaves its frame)
        reparentKeepWorld(doc, id, dest, null);
      }
    });
  }

  // ------------------------------------------------------------------ resize / rotate

  private startResize(doc: FacetDoc, s: EditorState, handle: Handle, page: Point, scaleTool: boolean): void {
    const ids = topLevelIds(doc, s.selection).filter((id) => !doc.getNode(id)?.locked);
    if (!ids.length) return;
    const withKids = (n: SceneNode) => n.type === 'group' || scaleTool;
    if (ids.length === 1) {
      const n = doc.getNode(ids[0])!;
      const parentWorld = doc.getWorldMatrix(n.parentId!);
      const world = doc.getWorldMatrix(n.id);
      const axisAligned = Math.abs(world[1]) < 1e-9 && Math.abs(world[2]) < 1e-9;
      this.gesture = {
        kind: 'resize',
        handle,
        startPage: page,
        mode: 'single',
        box: { x: n.x, y: n.y, width: n.width, height: n.height, rotation: n.rotation, flipX: n.flipX, flipY: n.flipY },
        node: n,
        parentWorld,
        items: withKids(n) ? snapshotItems(doc, [n.id], withKids) : [],
        children: FRAME_LIKE_TYPES.has(n.type) ? doc.getChildren(n.id) : [],
        bounds: nodeBounds(doc, n.id)!,
        targets: axisAligned ? this.snapTargets(doc, ids) : [],
        axisAligned,
        scaleTool,
        grabOffset: { x: 0, y: 0 },
      };
      if (axisAligned) this.anchorToEdge(this.gesture);
    } else {
      this.gesture = {
        kind: 'resize',
        handle,
        startPage: page,
        mode: 'multi',
        box: { x: 0, y: 0, width: 0, height: 0, rotation: 0, flipX: false, flipY: false },
        node: null,
        parentWorld: [1, 0, 0, 1, 0, 0],
        items: snapshotItems(doc, ids, withKids),
        children: [],
        bounds: selectionBounds(doc, ids)!,
        targets: this.snapTargets(doc, ids),
        axisAligned: true,
        scaleTool,
        grabOffset: { x: 0, y: 0 },
      };
      this.anchorToEdge(this.gesture);
    }
  }

  /** Moves the gesture start onto the grabbed edge and remembers the pointer offset. */
  private anchorToEdge(g: Gesture): void {
    if (g.kind !== 'resize') return;
    const { hx, hy } = handleDir(g.handle);
    const b = g.bounds;
    const edge = {
      x: hx === 1 ? b.x + b.width : hx === -1 ? b.x : g.startPage.x,
      y: hy === 1 ? b.y + b.height : hy === -1 ? b.y : g.startPage.y,
    };
    g.grabOffset = { x: g.startPage.x - edge.x, y: g.startPage.y - edge.y };
    g.startPage = edge;
  }

  private updateResize(
    doc: FacetDoc,
    s: EditorState,
    g: Extract<Gesture, { kind: 'resize' }>,
    page: Point,
    shift: boolean,
    alt: boolean,
    noSnap: boolean,
  ): void {
    const { hx, hy } = handleDir(g.handle);
    let p = page;
    this.guides = [];
    this.spacing = [];
    if (g.axisAligned) {
      // work with the edge position (pointer minus grab offset) so snapping aligns the edge itself
      p = { x: p.x - g.grabOffset.x, y: p.y - g.grabOffset.y };
      const th = SNAP_PX / s.viewport.zoom;
      if (s.snapToObjects && !noSnap && g.targets.length) {
        if (hx) {
          const r = snapValue(p.x, snapCandidates(g.targets, 'x'), th);
          p = { ...p, x: r.value };
          if (r.snapped !== null) this.guides.push(edgeGuide('x', r.snapped, g.targets, g.bounds));
        }
        if (hy) {
          const r = snapValue(p.y, snapCandidates(g.targets, 'y'), th);
          p = { ...p, y: r.value };
          if (r.snapped !== null) this.guides.push(edgeGuide('y', r.snapped, g.targets, g.bounds));
        }
      }
      if (s.snapToPixel) p = { x: hx ? Math.round(p.x) : p.x, y: hy ? Math.round(p.y) : p.y };
    }
    const keepRatio = shift || (g.node?.type === 'text' && g.scaleTool) || g.node?.type === 'sticky';
    const patches = new Map<string, NodePatch>();
    if (g.mode === 'single' && g.node) {
      const n = g.node;
      const nb = resizeBox(g.box, g.parentWorld, g.handle, g.startPage, p, { keepRatio, fromCenter: alt, min: 0.01 });
      if (n.type === 'line') nb.height = 0;
      if (g.items.length) {
        const Wold = multiply(g.parentWorld, localMatrix(g.box));
        const Wnew = multiply(g.parentWorld, localMatrix(nb));
        const sx = g.box.width ? nb.width / g.box.width : 1;
        const sy = g.box.height ? nb.height / g.box.height : 1;
        const T = multiply(Wnew, multiply(scaleM(sx, sy), invert(Wold)));
        const k = g.scaleTool ? Math.sqrt(Math.abs(sx * sy)) : undefined;
        for (const [id, patch] of applyWorldTransform(g.items, T, (pid) => doc.getWorldMatrix(pid), { scaleStyles: k })) patches.set(id, patch);
        patches.set(n.id, { ...patches.get(n.id), ...nb });
      } else {
        const patch: NodePatch & { textAutoResize?: SceneNode['textAutoResize'] } = { ...nb };
        if (n.type === 'text') {
          if (hy) patch.textAutoResize = 'none';
          else if (hx && n.textAutoResize === 'width') patch.textAutoResize = 'height';
        }
        patches.set(n.id, patch);
        if (g.children.length) for (const [id, cp] of constraintPatches(n, g.children, g.box.width, g.box.height, nb.width, nb.height)) patches.set(id, cp);
      }
      this.liveLabel = null;
    } else {
      const r = resizeRect(g.bounds, g.handle, g.startPage, p, { keepRatio, fromCenter: alt });
      const T = rectToRectMatrix(g.bounds, r.rect, r.flipX, r.flipY);
      const k = g.scaleTool ? Math.sqrt(Math.abs((r.rect.width / (g.bounds.width || 1)) * (r.rect.height / (g.bounds.height || 1)))) : undefined;
      for (const [id, patch] of applyWorldTransform(g.items, T, (pid) => doc.getWorldMatrix(pid), { scaleStyles: k })) patches.set(id, patch);
    }
    doc.transact(() => {
      for (const [id, patch] of patches) doc.updateNode(id, patch as Partial<SceneNode>);
    });
    this.requestRender();
  }

  private startLineEnd(doc: FacetDoc, s: EditorState, end: 0 | 1): void {
    const n = doc.getNode(topLevelIds(doc, s.selection)[0])!;
    const W = doc.getWorldMatrix(n.id);
    this.gesture = {
      kind: 'line-end',
      end,
      node: n,
      parentWorld: doc.getWorldMatrix(n.parentId!),
      p0: apply(W, { x: 0, y: 0 }),
      p1: apply(W, { x: n.width, y: 0 }),
    };
  }

  private startRotate(doc: FacetDoc, s: EditorState, page: Point): void {
    const ids = topLevelIds(doc, s.selection).filter((id) => !doc.getNode(id)?.locked);
    if (!ids.length) return;
    let center: Point;
    let baseRotation = 0;
    if (ids.length === 1) {
      const n = doc.getNode(ids[0])!;
      const W = doc.getWorldMatrix(n.id);
      center = apply(W, { x: n.width / 2, y: n.height / 2 });
      baseRotation = (Math.atan2(W[1], W[0]) * 180) / Math.PI;
    } else {
      const b = selectionBounds(doc, ids)!;
      center = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }
    this.gesture = {
      kind: 'rotate',
      center,
      startAngle: angleDeg(center, page),
      items: snapshotItems(doc, ids),
      baseRotation,
      single: ids.length === 1,
    };
  }

  private updateRotate(doc: FacetDoc, g: Extract<Gesture, { kind: 'rotate' }>, page: Point, shift: boolean, screen: Point): void {
    let delta = angleDeg(g.center, page) - g.startAngle;
    if (shift) delta = g.single ? snapAngle(g.baseRotation + delta) - g.baseRotation : snapAngle(delta);
    const T = rotationAbout(g.center, delta);
    const patches = applyWorldTransform(g.items, T, (pid) => doc.getWorldMatrix(pid));
    doc.transact(() => {
      for (const [id, patch] of patches) doc.updateNode(id, { x: patch.x, y: patch.y, rotation: patch.rotation, flipX: patch.flipX, flipY: patch.flipY });
    });
    let shown = g.single ? -(g.baseRotation + delta) : -delta;
    shown = ((shown % 360) + 540) % 360 - 180;
    this.liveLabel = { text: `${Math.round(shown * 10) / 10}°`, x: screen.x + 30, y: screen.y + 14 };
    this.requestRender();
  }

  // ------------------------------------------------------------------ drawing tools

  private startToolGesture(doc: FacetDoc, s: EditorState, e: PointerEvent, screen: Point, page: Point): void {
    const p = this.snapPx(page);
    if (s.tool === 'pen') {
      this.beginGesture(doc);
      if (!this.pen) {
        this.pen = { parentId: frameAt(doc, s.pageId!, p) ?? s.pageId!, anchors: [], cursor: null, closing: false };
        s.setSelection([]);
      }
      const first = this.pen.anchors[0];
      if (first && this.pen.anchors.length > 2) {
        const fs = apply(viewMatrix(s.viewport), first);
        if (Math.hypot(fs.x - screen.x, fs.y - screen.y) < 8) {
          this.finishPen(true);
          return;
        }
      }
      let pt = p;
      const last = this.pen.anchors[this.pen.anchors.length - 1];
      if (e.shiftKey && last) pt = constrain45(last, pt);
      this.pen.anchors.push({ x: pt.x, y: pt.y, out: null });
      this.gesture = { kind: 'pen-handle', index: this.pen.anchors.length - 1, startScreen: screen };
      this.requestRender();
      return;
    }
    const parentId = frameAt(doc, s.pageId!, p) ?? s.pageId!;
    if (s.tool === 'pencil') {
      this.beginGesture(doc);
      this.gesture = { kind: 'pencil', parentId, points: [page] };
      return;
    }
    if (s.tool === 'text') {
      this.gesture = { kind: 'text', startPage: p, startScreen: screen, parentId, current: p };
      return;
    }
    this.beginGesture(doc);
    this.gesture = { kind: 'draw', tool: s.tool, startPage: p, parentId, nodeId: null, startScreen: screen };
  }

  private updateDraw(doc: FacetDoc, s: EditorState, g: Extract<Gesture, { kind: 'draw' }>, page: Point, screen: Point, shift: boolean, alt: boolean): void {
    if (!g.nodeId && Math.hypot(screen.x - g.startScreen.x, screen.y - g.startScreen.y) < DRAG_THRESHOLD) return;
    let p = this.snapPx(page);
    const type = SHAPE_TOOLS[g.tool]!;
    const parentWorld = doc.getWorldMatrix(g.parentId);
    const inv = invert(parentWorld);
    let patch: Partial<SceneNode>;
    if (type === 'line') {
      if (shift) p = constrain45(g.startPage, p);
      const a = alt ? { x: 2 * g.startPage.x - p.x, y: 2 * g.startPage.y - p.y } : g.startPage;
      patch = lineFromPoints(a, p, parentWorld);
    } else {
      const a = apply(inv, g.startPage);
      let b = apply(inv, p);
      if (shift) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const m = Math.max(Math.abs(dx), Math.abs(dy));
        b = { x: a.x + Math.sign(dx || 1) * m, y: a.y + Math.sign(dy || 1) * m };
      }
      let r = rectFrom(a, b);
      if (alt) r = { x: a.x - Math.abs(b.x - a.x), y: a.y - Math.abs(b.y - a.y), width: Math.abs(b.x - a.x) * 2, height: Math.abs(b.y - a.y) * 2 };
      patch = { x: round2(r.x), y: round2(r.y), width: Math.max(0.01, round2(r.width)), height: Math.max(0.01, round2(r.height)) };
    }
    if (!g.nodeId) {
      g.nodeId = doc.createNode({
        type,
        parentId: g.parentId,
        ...(g.tool === 'arrow' ? { arrowEnd: 'arrow', name: 'Arrow' } : {}),
        ...nameFor(doc, type, g.parentId),
        ...patch,
      } as SceneNode & { parentId: string });
      s.set({ selection: [g.nodeId] });
    } else doc.updateNode(g.nodeId, patch);
    const n = doc.getNode(g.nodeId)!;
    this.liveLabel = {
      text: type === 'line' ? `${Math.round(n.width)}` : `${Math.round(n.width * 100) / 100} × ${Math.round(n.height * 100) / 100}`,
      x: screen.x,
      y: screen.y + 24,
    };
    this.requestRender();
  }

  private finishDraw(doc: FacetDoc, s: EditorState, g: Extract<Gesture, { kind: 'draw' }>): void {
    const type = SHAPE_TOOLS[g.tool]!;
    let id = g.nodeId;
    if (!id) {
      // click without drag: default size at the click point
      const local = apply(invert(doc.getWorldMatrix(g.parentId)), g.startPage);
      const size = 100;
      id = doc.createNode({
        type,
        parentId: g.parentId,
        ...(g.tool === 'arrow' ? { arrowEnd: 'arrow', name: 'Arrow' } : {}),
        ...nameFor(doc, type, g.parentId),
        x: Math.round(local.x),
        y: Math.round(local.y),
        width: size,
        height: type === 'line' ? 0 : size,
      } as SceneNode & { parentId: string });
    }
    if (type === 'frame' && g.nodeId) {
      // adopt siblings drawn over
      const fb = nodeBounds(doc, id)!;
      const sibs = doc.getChildren(g.parentId).filter((k) => k.id !== id && k.visible && !k.locked);
      for (const k of sibs) {
        const kb = nodeBounds(doc, k.id);
        if (kb && rectContains(fb, kb)) reparentKeepWorld(doc, k.id, id, null);
      }
    }
    this.afterCreate(id);
  }

  private finishText(doc: FacetDoc, s: EditorState, g: Extract<Gesture, { kind: 'text' }>): void {
    const local = apply(invert(doc.getWorldMatrix(g.parentId)), g.startPage);
    const end = apply(invert(doc.getWorldMatrix(g.parentId)), g.current);
    const dragged = Math.abs(end.x - local.x) * s.viewport.zoom > DRAG_THRESHOLD * 2;
    doc.stopCapturing();
    const fontSize = 16;
    const id = doc.createNode({
      type: 'text',
      parentId: g.parentId,
      x: Math.round(Math.min(local.x, dragged ? end.x : local.x)),
      y: Math.round(local.y - (dragged ? 0 : fontSize * 0.6)),
      width: dragged ? Math.max(4, Math.round(Math.abs(end.x - local.x))) : 1,
      height: Math.round(fontSize * 1.2),
      textAutoResize: dragged ? 'height' : 'width',
      characters: '',
    });
    s.set({ selection: [id], editingTextId: id, hoverId: null });
    if (!s.toolLocked) s.setTool('move');
  }

  private finishPencil(doc: FacetDoc, g: Extract<Gesture, { kind: 'pencil' }>): void {
    const inv = invert(doc.getWorldMatrix(g.parentId));
    const z = editor.get().viewport.zoom;
    const data = pencilToVector(g.points.map((p) => apply(inv, p)), 1.2 / z);
    if (!data) return;
    const id = doc.createNode({
      type: 'vector',
      parentId: g.parentId,
      name: 'Pencil',
      ...data,
      strokeWidth: 2,
      strokeCap: 'round',
      strokeJoin: 'round',
    });
    this.afterCreate(id);
  }

  /** Commits the pen path as a vector node. */
  finishPen(closed: boolean): void {
    const pen = this.pen;
    this.pen = null;
    this.gesture = null;
    const doc = editor.get().doc;
    if (!pen || !doc) {
      this.requestRender();
      return;
    }
    const inv = invert(doc.getWorldMatrix(pen.parentId));
    const anchors = pen.anchors.map((a) => ({ ...apply(inv, a), out: a.out ? apply(inv, a.out) : null }));
    const data = penToVector(anchors, closed);
    if (data) {
      const id = step(doc, () => doc.createNode({ type: 'vector', parentId: pen.parentId, name: 'Vector', ...data }));
      this.afterCreate(id);
    }
    this.endGesture(doc);
    this.requestRender();
  }
}

// ------------------------------------------------------------------ small helpers

function edgeGuide(axis: 'x' | 'y', pos: number, targets: Rect[], moving: Rect): SnapGuide {
  let from = axis === 'x' ? moving.y : moving.x;
  let to = axis === 'x' ? moving.y + moving.height : moving.x + moving.width;
  for (const t of targets) {
    const edges = axis === 'x' ? [t.x, t.x + t.width / 2, t.x + t.width] : [t.y, t.y + t.height / 2, t.y + t.height];
    if (!edges.some((e) => Math.abs(e - pos) < 0.5)) continue;
    from = Math.min(from, axis === 'x' ? t.y : t.x);
    to = Math.max(to, axis === 'x' ? t.y + t.height : t.x + t.width);
  }
  return { axis, pos, from, to };
}

function rectFrom(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function constrain45(origin: Point, p: Point): Point {
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  const len = Math.hypot(dx, dy);
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: origin.x + Math.cos(a) * len, y: origin.y + Math.sin(a) * len };
}

function pointInQuad(p: Point, q: Point[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(c) < 1e-9) continue;
    const s = Math.sign(c);
    if (!sign) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Line node transform from two page points. */
export function lineFromPoints(p0: Point, p1: Point, parentWorld: Matrix): Partial<SceneNode> {
  const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
  const world: Matrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), p0.x, p0.y];
  const t = transformFromWorld(world, parentWorld, len, 0);
  return { ...t, width: round2(Math.max(0.01, len)), height: 0 };
}

/** "Rectangle 3" style default names, numbered per parent. */
function nameFor(doc: FacetDoc, type: NodeType, parentId: string): { name?: string } {
  if (type !== 'frame') return {};
  const count = doc.getChildren(parentId).filter((n) => n.type === 'frame').length;
  return { name: `Frame ${count + 1}` };
}
