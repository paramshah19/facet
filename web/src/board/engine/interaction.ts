// Board interaction layer. Sits in front of the design CanvasController (capture-phase listeners on
// the host element) and claims only the gestures that are board specific: sticky/shape/section/
// connector/marker tools, connector dots, connector handles and double-click text editing.
// Move, resize, marquee, pan, zoom and undo stay with the design controller.
import { apply, invert, type ConnectorEnd, type FacetDoc, type Point, type SceneNode } from '@facet/shared';
import { editor, type EditorState } from '../../editor/state/store';
import type { CanvasController } from '../../editor/engine/controller';
import { hitTest } from '../../editor/engine/hitTest';
import { pencilToVector } from '../../editor/engine/tools/penPath';
import { screenToPage, viewMatrix } from '../../editor/engine/viewport';
import {
  DEFAULT_CONNECTOR_LINE_TYPE,
  connectorGeometry,
  createConnector,
  fractionNearest,
  freeEnd,
  glueTargetAt,
  gluedEnd,
  isAttachable,
  nearestSide,
  pointAtFraction,
  sidePoint,
  SIDES,
  type Side,
} from './connectors';
import { BOARD_STROKE, DEFAULT_SHAPE_SIZE, createSection, createShape, createSticky, parentFor, placeConnectedShape } from './actions';
import { boardOutlinePath, BOARD_INK_DARK } from './draw';
import { MARKER_INK } from '../../editor/engine/render';

const DRAG = 4;
const DOT_OFFSET = 16;
const DOT_HIT = 10;
const HANDLE_HIT = 9;
const BLUE = '#0d99ff';
const DOT = '#7cc4f8';

type G =
  | { k: 'create'; tool: 'shape' | 'section'; startPage: Point; startScreen: Point; id: string | null; parent: string }
  | { k: 'sticky'; startScreen: Point; page: Point }
  | { k: 'connect'; startEnd: ConnectorEnd; startScreen: Point; id: string | null; ignore: string | null }
  | { k: 'conn-end'; id: string; which: 'connectorStart' | 'connectorEnd' }
  | { k: 'conn-mid'; id: string }
  | { k: 'marker'; points: Point[] };

const r = (v: number) => Math.round(v);

export class BoardInteraction {
  private gesture: G | null = null;
  private disposers: (() => void)[] = [];
  private pointerId: number | null = null;
  private hoverNode: string | null = null;
  private dropTarget: { id: string; side: Side | 'auto' } | null = null;
  private lastScreen: Point = { x: -999, y: -999 };
  private savedTimeout: number | null = null;

  constructor(
    private host: HTMLElement,
    private canvas: HTMLCanvasElement,
    private controller: CanvasController,
  ) {}

  start(): void {
    const on = (type: string, fn: (e: never) => void) => {
      this.host.addEventListener(type, fn as EventListener, true);
      this.disposers.push(() => this.host.removeEventListener(type, fn as EventListener, true));
    };
    on('pointerdown', (e: PointerEvent) => this.onDown(e));
    on('pointermove', (e: PointerEvent) => this.onMove(e));
    on('pointerup', (e: PointerEvent) => this.onUp(e, false));
    on('pointercancel', (e: PointerEvent) => this.onUp(e, true));
    on('dblclick', (e: MouseEvent) => this.onDblClick(e));
    this.controller.overlayPainter = (ctx, s) => this.paint(ctx, s);
  }

  destroy(): void {
    this.disposers.forEach((d) => d());
    this.disposers = [];
    this.controller.overlayPainter = null;
  }

  /** True while a board gesture is running. */
  isBusy(): boolean {
    return !!this.gesture;
  }

  // ------------------------------------------------------------------ helpers

  private screenPoint(e: { clientX: number; clientY: number }): Point {
    const b = this.canvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }

  private claim(e: Event): void {
    e.stopPropagation();
    e.preventDefault();
  }

  private begin(e: PointerEvent, doc: FacetDoc): void {
    this.pointerId = e.pointerId;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic */
    }
    doc.stopCapturing();
    if (this.savedTimeout === null) {
      this.savedTimeout = doc.undoManager.captureTimeout;
      doc.undoManager.captureTimeout = 1e9;
    }
  }

  private end(doc: FacetDoc | null): void {
    if (this.pointerId !== null) {
      try {
        this.canvas.releasePointerCapture(this.pointerId);
      } catch {
        /* ignore */
      }
      this.pointerId = null;
    }
    if (doc && this.savedTimeout !== null) {
      doc.undoManager.captureTimeout = this.savedTimeout;
      // a node just created for text entry keeps its undo step open so the typing joins it
      if (!editor.get().editingTextId) doc.stopCapturing();
    }
    this.savedTimeout = null;
    this.gesture = null;
    this.dropTarget = null;
    this.controller.requestRender();
  }

  private zoom(): number {
    return editor.get().viewport.zoom;
  }

  private afterCreate(id: string, edit: boolean, keepTool = false): void {
    const s = editor.get();
    s.set({ selection: [id], hoverId: null, editingTextId: edit ? id : null });
    if (!keepTool && !s.toolLocked) s.setTool('move');
  }

  /** Glue target under a page point plus the side to use (a nearby dot, else 'auto'). */
  private glueAt(doc: FacetDoc, page: Point, ignore: string | null): { node: SceneNode; side: Side | 'auto' } | null {
    const s = editor.get();
    const z = s.viewport.zoom;
    const node = glueTargetAt(doc, s.pageId!, page, 2 / z, ignore ? new Set([ignore]) : undefined);
    if (!node) return null;
    const ns = nearestSide(doc, node, page);
    return { node, side: ns.dist * z <= 40 ? ns.side : 'auto' };
  }

  /** The four connector dots (page points) of a node. */
  private dots(doc: FacetDoc, n: SceneNode): { side: Side; at: Point }[] {
    const off = DOT_OFFSET / this.zoom();
    return SIDES.map((side) => {
      const sp = sidePoint(doc, n, side);
      return { side, at: { x: sp.point.x + sp.dir.x * off, y: sp.point.y + sp.dir.y * off } };
    });
  }

  private dotNodeId(s: EditorState): string | null {
    const doc = s.doc;
    if (!doc || s.readOnly) return null;
    if (s.tool !== 'move' && s.tool !== 'connector') return null;
    if (s.tool === 'move' && s.selection.length === 1) {
      const n = doc.getNode(s.selection[0]);
      if (isAttachable(n)) return n.id;
    }
    const h = this.hoverNode;
    return h && isAttachable(doc.getNode(h)) ? h : null;
  }

  // ------------------------------------------------------------------ pointer

  private onDown(e: PointerEvent): void {
    const s = editor.get();
    const doc = s.doc;
    if (!doc || !s.pageId || e.button !== 0) return;
    if (s.shapePicker) s.set({ shapePicker: null });
    if (s.tool === 'hand' || s.tool === 'comment' || s.tool === 'text' || s.tool === 'image' || s.tool === 'pen' || s.tool === 'pencil') return;
    if ((e.target as HTMLElement | null)?.closest?.('[data-board-ui]')) return;
    if (s.readOnly) return;
    const screen = this.screenPoint(e);
    const page = screenToPage(s.viewport, screen);
    const z = s.viewport.zoom;

    switch (s.tool) {
      case 'sticky':
        this.claim(e);
        this.begin(e, doc);
        this.gesture = { k: 'sticky', startScreen: screen, page };
        return;
      case 'shape':
      case 'section':
        this.claim(e);
        this.begin(e, doc);
        this.gesture = { k: 'create', tool: s.tool, startPage: page, startScreen: screen, id: null, parent: s.tool === 'shape' ? parentFor(doc, s.pageId, page) : s.pageId };
        return;
      case 'marker':
        this.claim(e);
        this.begin(e, doc);
        this.gesture = { k: 'marker', points: [page] };
        return;
      case 'connector': {
        this.claim(e);
        this.begin(e, doc);
        const g = this.glueAt(doc, page, null);
        this.gesture = {
          k: 'connect',
          startEnd: g ? gluedEnd(doc, g.node.id, g.side) : freeEnd(page),
          startScreen: screen,
          id: null,
          ignore: null,
        };
        return;
      }
      case 'move':
        break;
      default:
        return;
    }

    // selected connector handles
    if (s.selection.length === 1) {
      const c = doc.getNode(s.selection[0]);
      if (c?.type === 'connector') {
        const geo = connectorGeometry(doc, c);
        const to = (p: Point) => apply(viewMatrix(s.viewport), p);
        const ends: ['connectorStart' | 'connectorEnd', Point][] = [
          ['connectorStart', geo.start.point],
          ['connectorEnd', geo.end.point],
        ];
        for (const [which, p] of ends) {
          const sp = to(p);
          if (Math.hypot(sp.x - screen.x, sp.y - screen.y) <= HANDLE_HIT) {
            this.claim(e);
            this.begin(e, doc);
            this.gesture = { k: 'conn-end', id: c.id, which };
            return;
          }
        }
        const mid = to(pointAtFraction(geo.polyline, c.labelPosition ?? 0.5).point);
        if (Math.hypot(mid.x - screen.x, mid.y - screen.y) <= HANDLE_HIT) {
          this.claim(e);
          this.begin(e, doc);
          this.gesture = { k: 'conn-mid', id: c.id };
          return;
        }
      }
    }

    // connector dots
    const dn = this.dotNodeId(s);
    const node = dn ? doc.getNode(dn) : null;
    if (node) {
      for (const d of this.dots(doc, node)) {
        const sp = apply(viewMatrix(s.viewport), d.at);
        if (Math.hypot(sp.x - screen.x, sp.y - screen.y) <= DOT_HIT) {
          this.claim(e);
          this.begin(e, doc);
          this.gesture = { k: 'connect', startEnd: gluedEnd(doc, node.id, d.side), startScreen: screen, id: null, ignore: node.id };
          return;
        }
      }
    }
    void z;
  }

  private onMove(e: PointerEvent): void {
    const s = editor.get();
    const doc = s.doc;
    const screen = this.screenPoint(e);
    this.lastScreen = screen;
    if (!doc || !s.pageId) return;
    const g = this.gesture;
    if (!g) {
      if ((s.tool === 'move' || s.tool === 'connector') && !this.controller.isBusy()) this.updateHover(doc, s, screen);
      return;
    }
    e.stopPropagation();
    const page = screenToPage(s.viewport, screen);
    switch (g.k) {
      case 'create':
        this.moveCreate(doc, s, g, page, screen, e.shiftKey);
        break;
      case 'connect':
        this.moveConnect(doc, s, g, page, screen);
        break;
      case 'conn-end':
        this.moveConnEnd(doc, s, g, page);
        break;
      case 'conn-mid': {
        const c = doc.getNode(g.id);
        if (c) doc.updateNode(g.id, { labelPosition: Math.round(fractionNearest(connectorGeometry(doc, c).polyline, page) * 1000) / 1000 });
        break;
      }
      case 'marker':
        g.points.push(page);
        break;
      case 'sticky':
        break;
    }
    this.controller.requestRender();
  }

  private updateHover(doc: FacetDoc, s: EditorState, screen: Point): void {
    const page = screenToPage(s.viewport, screen);
    const hit = hitTest(doc, s.pageId!, page, { deep: true, tolerance: 4 / s.viewport.zoom });
    let next = hit && isAttachable(doc.getNode(hit)) ? hit : null;
    if (!next && this.hoverNode) {
      // keep the dots while the pointer travels toward one of them
      const n = doc.getNode(this.hoverNode);
      if (n) {
        const view = viewMatrix(s.viewport);
        const l = apply(invert(multiplyWorld(doc, n, view)), screen);
        const m = DOT_OFFSET + 14;
        const z = s.viewport.zoom;
        if (l.x >= -m / z && l.y >= -m / z && l.x <= n.width + m / z && l.y <= n.height + m / z) next = this.hoverNode;
      }
    }
    if (next !== this.hoverNode) {
      this.hoverNode = next;
      this.controller.requestRender();
    }
  }

  private moveCreate(doc: FacetDoc, s: EditorState, g: Extract<G, { k: 'create' }>, page: Point, screen: Point, shift: boolean): void {
    if (!g.id && Math.hypot(screen.x - g.startScreen.x, screen.y - g.startScreen.y) < DRAG) return;
    let dx = page.x - g.startPage.x;
    let dy = page.y - g.startPage.y;
    if (shift) {
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * m;
      dy = Math.sign(dy || 1) * m;
    }
    const rect = { x: Math.min(g.startPage.x, g.startPage.x + dx), y: Math.min(g.startPage.y, g.startPage.y + dy), width: Math.abs(dx), height: Math.abs(dy) };
    if (!g.id) {
      g.id = g.tool === 'shape' ? createShape(doc, s.pageId!, rect, s.boardShapeType, g.parent) : createSection(doc, s.pageId!, rect);
      s.set({ selection: [g.id] });
      return;
    }
    const n = doc.getNode(g.id);
    if (!n) return;
    const l = apply(invert(doc.getWorldMatrix(n.parentId!)), rect);
    doc.updateNode(g.id, { x: r(l.x), y: r(l.y), width: Math.max(8, r(rect.width)), height: Math.max(8, r(rect.height)) });
  }

  private connectEnd(doc: FacetDoc, page: Point, ignore: string | null): ConnectorEnd {
    const g = this.glueAt(doc, page, ignore);
    this.dropTarget = g ? { id: g.node.id, side: g.side } : null;
    return g ? gluedEnd(doc, g.node.id, g.side) : freeEnd(page);
  }

  private moveConnect(doc: FacetDoc, s: EditorState, g: Extract<G, { k: 'connect' }>, page: Point, screen: Point): void {
    if (!g.id) {
      if (Math.hypot(screen.x - g.startScreen.x, screen.y - g.startScreen.y) < DRAG + 2) return;
      g.id = createConnector(doc, s.pageId!, g.startEnd, freeEnd(page), { lineType: DEFAULT_CONNECTOR_LINE_TYPE, strokeWidth: BOARD_STROKE });
      s.set({ selection: [g.id] });
    }
    const end = this.connectEnd(doc, page, g.ignore);
    doc.updateNode(g.id, { connectorEnd: end });
  }

  private moveConnEnd(doc: FacetDoc, s: EditorState, g: Extract<G, { k: 'conn-end' }>, page: Point): void {
    const c = doc.getNode(g.id);
    if (!c) return;
    const other = g.which === 'connectorStart' ? c.connectorEnd?.nodeId ?? null : c.connectorStart?.nodeId ?? null;
    void other;
    const end = this.connectEnd(doc, page, null);
    doc.updateNode(g.id, { [g.which]: end } as Partial<SceneNode>);
  }

  private onUp(e: PointerEvent, cancelled: boolean): void {
    const g = this.gesture;
    if (!g) return;
    e.stopPropagation();
    const s = editor.get();
    const doc = s.doc;
    if (!doc || !s.pageId) return this.end(doc);
    const screen = this.screenPoint(e);
    const page = screenToPage(s.viewport, screen);
    if (!cancelled) {
      switch (g.k) {
        case 'sticky':
          if (Math.hypot(screen.x - g.startScreen.x, screen.y - g.startScreen.y) < DRAG * 2) this.afterCreate(createSticky(doc, s.pageId, page), true);
          break;
        case 'create':
          this.finishCreate(doc, s, g, page);
          break;
        case 'connect':
          this.finishConnect(doc, s, g, screen);
          break;
        case 'marker':
          this.finishMarker(doc, s, g);
          break;
        default:
          break;
      }
    }
    this.end(doc);
  }

  private finishCreate(doc: FacetDoc, s: EditorState, g: Extract<G, { k: 'create' }>, page: Point): void {
    if (g.tool === 'shape') {
      let id = g.id;
      if (!id) {
        const { width, height } = DEFAULT_SHAPE_SIZE;
        id = createShape(doc, s.pageId!, { x: page.x - width / 2, y: page.y - height / 2, width, height }, s.boardShapeType, g.parent);
      }
      this.afterCreate(id, true);
    } else {
      let id = g.id;
      if (!id) id = createSection(doc, s.pageId!, { x: page.x - 320, y: page.y - 130, width: 640, height: 260 });
      this.afterCreate(id, false);
    }
  }

  private finishConnect(doc: FacetDoc, s: EditorState, g: Extract<G, { k: 'connect' }>, screen: Point): void {
    if (!g.id) return;
    const c = doc.getNode(g.id);
    if (!c) return;
    if (!c.connectorEnd?.nodeId) {
      const moved = Math.hypot(screen.x - g.startScreen.x, screen.y - g.startScreen.y);
      if (moved < 24) {
        doc.deleteNodes([g.id]);
        s.set({ selection: [] });
        return;
      }
      const b = this.canvas.getBoundingClientRect();
      s.set({
        selection: [g.id],
        tool: 'move',
        toolLocked: false,
        shapePicker: { x: screen.x, y: screen.y, connectorId: g.id, clientX: screen.x + b.left, clientY: screen.y + b.top },
      });
      return;
    }
    s.set({ selection: [g.id] });
    if (s.tool === 'connector' && !s.toolLocked) s.setTool('move');
  }

  private finishMarker(doc: FacetDoc, s: EditorState, g: Extract<G, { k: 'marker' }>): void {
    const data = pencilToVector(g.points, 1.2 / s.viewport.zoom);
    if (!data) return;
    const id = doc.createNode({
      type: 'vector',
      parentId: s.pageId!,
      name: 'Marker',
      ...data,
      strokes: [{ type: 'solid', color: MARKER_INK, opacity: 1, visible: true }],
      strokeWidth: 6,
      strokeCap: 'round',
      strokeJoin: 'round',
    });
    s.set({ selection: [id], hoverId: null });
  }

  private onDblClick(e: MouseEvent): void {
    const s = editor.get();
    const doc = s.doc;
    if (!doc || !s.pageId || s.readOnly || s.tool !== 'move') return;
    const page = screenToPage(s.viewport, this.screenPoint(e));
    const id = hitTest(doc, s.pageId, page, { deep: true, tolerance: 4 / s.viewport.zoom });
    const n = id ? doc.getNode(id) : undefined;
    if (!n) return;
    if (n.type === 'shape' || n.type === 'sticky' || n.type === 'connector' || n.type === 'section') {
      this.claim(e);
      s.set({ selection: [n.id], editingTextId: n.id });
    }
  }

  // ------------------------------------------------------------------ overlay

  private paint(ctx: CanvasRenderingContext2D, s: EditorState): void {
    const doc = s.doc;
    if (!doc || !s.pageId) return;
    const view = viewMatrix(s.viewport);
    const z = s.viewport.zoom;
    const toS = (p: Point) => apply(view, p);
    const g = this.gesture;
    const quiet = this.controller.isBusy();

    // connector dots on the hovered / selected shape
    const dn = quiet || (g && g.k !== 'connect') ? null : this.dotNodeId(s);
    const dnode = dn ? doc.getNode(dn) : null;
    if (dnode && !s.editingTextId) {
      for (const d of this.dots(doc, dnode)) {
        const p = toS(d.at);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = DOT;
        ctx.fill();
      }
    }

    // glue target highlight while dragging a connector end
    if (this.dropTarget) {
      const t = doc.getNode(this.dropTarget.id);
      if (t) {
        const m = multiplyWorld(doc, t, view);
        ctx.save();
        ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
        ctx.strokeStyle = BLUE;
        ctx.lineWidth = 2 / z;
        ctx.stroke(t.type === 'shape' ? boardOutlinePath(t) : new Path2D(`M0 0H${t.width}V${t.height}H0Z`));
        ctx.restore();
        for (const d of this.dots(doc, t)) {
          const p = toS(d.at);
          ctx.beginPath();
          ctx.arc(p.x, p.y, d.side === this.dropTarget.side ? 5 : 3.5, 0, Math.PI * 2);
          ctx.fillStyle = d.side === this.dropTarget.side ? BLUE : DOT;
          ctx.fill();
        }
      }
    }

    // selected connector handles
    if (s.selection.length === 1 && !s.editingTextId) {
      const c = doc.getNode(s.selection[0]);
      if (c?.type === 'connector') {
        const geo = connectorGeometry(doc, c);
        for (const p of [geo.start.point, geo.end.point]) {
          const sp = toS(p);
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = BLUE;
          ctx.stroke();
        }
        const mid = toS(pointAtFraction(geo.polyline, c.labelPosition ?? 0.5).point);
        ctx.beginPath();
        ctx.roundRect(mid.x - 8, mid.y - 2.5, 16, 5, 2.5);
        ctx.fillStyle = BLUE;
        ctx.fill();
      }
    }

    // ghost of the shape the picker will create
    if (s.shapePicker) {
      const placed = placeConnectedShape(doc, s.shapePicker.connectorId);
      if (placed) {
        const a = toS({ x: placed.rect.x, y: placed.rect.y });
        ctx.save();
        ctx.transform(z, 0, 0, z, a.x, a.y);
        const ghost: SceneNode = { ...(doc.getNode(s.shapePicker.connectorId) as SceneNode), type: 'shape', shapeType: s.boardShapeType, width: placed.rect.width, height: placed.rect.height, cornerRadius: 4 };
        ctx.fillStyle = 'rgba(0,0,0,0.1)';
        ctx.fill(boardOutlinePath({ ...ghost, id: '__ghost__' }));
        ctx.restore();
      }
    }

    // marker preview
    if (g?.k === 'marker' && g.points.length > 1) {
      ctx.strokeStyle = document.documentElement.dataset.theme === 'dark' ? BOARD_INK_DARK : MARKER_INK;
      ctx.lineWidth = 6 * z;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      g.points.forEach((p, i) => {
        const q = toS(p);
        if (i) ctx.lineTo(q.x, q.y);
        else ctx.moveTo(q.x, q.y);
      });
      ctx.stroke();
    }
  }
}

function multiplyWorld(doc: FacetDoc, n: SceneNode, view: [number, number, number, number, number, number]): [number, number, number, number, number, number] {
  const W = doc.getWorldMatrix(n.id);
  return [
    view[0] * W[0] + view[2] * W[1],
    view[1] * W[0] + view[3] * W[1],
    view[0] * W[2] + view[2] * W[3],
    view[1] * W[2] + view[3] * W[3],
    view[0] * W[4] + view[2] * W[5] + view[4],
    view[1] * W[4] + view[3] * W[5] + view[5],
  ];
}

