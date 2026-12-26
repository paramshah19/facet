// Draws and drives a prototype: renders the current frame (plus overlays) into a canvas, turns pointer
// input into interactions, and animates transitions between scenes. DOM only through the canvas it is given.
import { transformRect, type FacetDoc, type Interaction, type Point, type Rect } from '@facet/shared';
import { onImageLoaded } from '../editor/engine/images';
import { renderScene } from '../editor/engine/render';
import {
  delayedInteractions,
  ease,
  effectiveType,
  initialState,
  interactionsAt,
  interactiveNodes,
  isFrameLike,
  runInteraction,
  startFrame,
  transitionFrame,
  type Hit,
  type ProtoState,
  type Step,
  type Transition,
} from './engine';

const STAGE_BG = '#1d1c27';
const PADDING = 24;
const MAX_ZOOM = 1;

interface Layout {
  /** Page → CSS px matrix for the base frame. */
  base: [number, number, number, number, number, number];
  /** Screen rect of the base frame in CSS px. */
  rect: Rect;
  zoom: number;
}

interface Animation {
  from: HTMLCanvasElement;
  to: HTMLCanvasElement;
  t0: number;
  transition: Transition;
  clip: Rect;
}

export interface PlayerOptions {
  onChange?: () => void;
  openUrl?: (url: string) => void;
  /** A click hit nothing interactive (the UI may flash the hotspots). */
  onMiss?: () => void;
}

export class Player {
  state: ProtoState;
  private anim: Animation | null = null;
  private raf = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private hoverKey: string | null = null;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private readonly offs: Array<() => void> = [];
  private destroyed = false;
  private readonly start: string | null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly doc: FacetDoc,
    private readonly opts: PlayerOptions = {},
    requestedFrame?: string | null,
  ) {
    this.start = startFrame(doc, requestedFrame);
    this.state = initialState(this.start);
    this.offs.push(
      onImageLoaded(() => this.draw()),
      doc.subscribe(() => this.onDocChange()),
    );
    this.resize();
    this.arrive();
  }

  // ------------------------------------------------------------------ public

  get canBack(): boolean {
    return this.state.overlays.length > 0 || this.state.history.length > 0;
  }

  back(): void {
    this.apply(runInteraction(this.doc, this.state, backInteraction(), this.state.frameId ?? ''));
  }

  restart(): void {
    this.cancelAnimation();
    this.state = initialState(startFrame(this.doc, this.start));
    this.arrive();
    this.changed();
  }

  /** Jump to a frame without animation or history (frame picker). */
  jumpTo(frameId: string): void {
    if (!isFrameLike(this.doc.getNode(frameId))) return;
    this.cancelAnimation();
    this.state = initialState(frameId);
    this.arrive();
    this.changed();
  }

  closeOverlay(): void {
    if (this.state.overlays.length) this.back();
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, Math.round(r.width));
    this.h = Math.max(1, Math.round(r.height));
    this.dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const pw = Math.round(this.w * this.dpr);
    const ph = Math.round(this.h * this.dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.cancelAnimation();
    this.draw();
  }

  destroy(): void {
    this.destroyed = true;
    this.clearTimers();
    cancelAnimationFrame(this.raf);
    this.offs.forEach((o) => o());
  }

  /** Screen rects (CSS px) of everything clickable in the current view, for hotspot hints. */
  hotspots(): Rect[] {
    const out: Rect[] = [];
    for (const { id, m } of this.scenes()) {
      for (const n of interactiveNodes(this.doc, id)) {
        if (!n.interactions?.some((i) => i.trigger !== 'after-delay')) continue;
        if (n.id === id) continue;
        const r = transformRect(multiplyM(m, this.doc.getWorldMatrix(n.id)), { x: 0, y: 0, width: n.width, height: n.height });
        out.push(r);
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ input

  /** Pointer position in CSS px relative to the canvas. */
  pointer(kind: 'down' | 'up' | 'click' | 'move', x: number, y: number): void {
    if (this.destroyed || !this.state.frameId) return;
    if (this.anim) this.finishAnimation();
    if (kind === 'move') {
      this.hover({ x, y });
      return;
    }
    const trigger = kind === 'down' ? 'press' : kind === 'click' ? 'click' : null;
    if (!trigger) return;
    const hits = this.hitsAt({ x, y }, trigger);
    if (hits.outside && trigger === 'click' && this.state.overlays.length) {
      // click outside the top overlay dismisses it
      this.back();
      return;
    }
    if (!hits.list.length) {
      if (trigger === 'click') this.opts.onMiss?.();
      return;
    }
    for (const h of hits.list) this.fire(h);
  }

  /** CSS cursor for the pointer position. */
  cursorAt(x: number, y: number): string {
    const p = { x, y };
    for (const t of ['click', 'press', 'hover'] as const) if (this.hitsAt(p, t).list.length) return 'pointer';
    return 'default';
  }

  // ------------------------------------------------------------------ internals

  private fire(hit: Hit): void {
    this.apply(runInteraction(this.doc, this.state, hit.interaction, hit.nodeId));
  }

  private hover(p: Point): void {
    const hits = this.hitsAt(p, 'hover').list;
    const key = hits.map((h) => h.interaction.id).join(',') || null;
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    for (const h of hits) this.fire(h);
  }

  private apply(step: Step): void {
    switch (step.kind) {
      case 'url':
        this.opts.openUrl?.(step.url);
        return;
      case 'none':
        return;
      case 'navigate':
      case 'overlay': {
        const before = this.snapshot();
        this.cancelAnimation();
        this.state = step.state;
        this.hoverKey = null;
        const t = step.transition;
        const type = effectiveType(t.type);
        if (type === 'instant' || t.durationMs <= 0 || !before) {
          this.draw();
        } else {
          const after = this.snapshot();
          const clip = this.layout()?.rect ?? { x: 0, y: 0, width: this.w, height: this.h };
          if (after) {
            this.anim = { from: before, to: after, t0: performance.now(), transition: t, clip };
            this.tick();
          } else this.draw();
        }
        this.arrive();
        this.changed();
        return;
      }
    }
  }

  /** Called when a frame/overlay becomes visible: schedules its after-delay interactions. */
  private arrive(): void {
    this.clearTimers();
    this.hoverKey = null;
    const ids = [this.state.frameId, ...this.state.overlays].filter((x): x is string => !!x);
    for (const id of ids) {
      for (const h of delayedInteractions(this.doc, id)) {
        const delay = Math.max(0, h.interaction.delayMs || 0);
        const stateAtSchedule = this.state;
        this.timers.push(
          setTimeout(() => {
            if (this.destroyed || this.state !== stateAtSchedule) return;
            this.fire(h);
          }, delay),
        );
      }
    }
    this.draw();
  }

  private clearTimers(): void {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }

  private changed(): void {
    this.opts.onChange?.();
  }

  private onDocChange(): void {
    const s = this.state;
    const frameOk = !!s.frameId && isFrameLike(this.doc.getNode(s.frameId));
    if (!frameOk) {
      // the shown frame was deleted by an editor: start over from the (new) start frame
      this.state = initialState(startFrame(this.doc, this.start));
      this.arrive();
      this.changed();
      return;
    }
    const overlays = s.overlays.filter((o) => isFrameLike(this.doc.getNode(o)));
    const history = s.history.filter((h) => isFrameLike(this.doc.getNode(h.frameId)));
    if (overlays.length !== s.overlays.length || history.length !== s.history.length) {
      this.state = { ...s, overlays, history };
      this.changed();
    }
    if (!this.anim) this.draw();
    this.changed();
  }

  // ------------------------------------------------------------------ geometry

  private layout(state: ProtoState = this.state): Layout | null {
    if (!state.frameId || !this.doc.getNode(state.frameId)) return null;
    const n = this.doc.getNode(state.frameId)!;
    const world = this.doc.getWorldMatrix(n.id);
    const bb = transformRect(world, { x: 0, y: 0, width: n.width, height: n.height });
    const z = Math.min(MAX_ZOOM, (this.w - PADDING * 2) / Math.max(bb.width, 1), (this.h - PADDING * 2) / Math.max(bb.height, 1));
    const zoom = Math.max(0.02, z);
    const ox = (this.w - bb.width * zoom) / 2;
    const oy = (this.h - bb.height * zoom) / 2;
    return {
      base: [zoom, 0, 0, zoom, ox - bb.x * zoom, oy - bb.y * zoom],
      rect: { x: ox, y: oy, width: bb.width * zoom, height: bb.height * zoom },
      zoom,
    };
  }

  /** Visible scenes bottom to top with their page → screen matrices. */
  private scenes(state: ProtoState = this.state): { id: string; m: Layout['base']; box: Rect }[] {
    const lay = this.layout(state);
    if (!lay || !state.frameId) return [];
    const out = [{ id: state.frameId, m: lay.base, box: lay.rect }];
    const cx = lay.rect.x + lay.rect.width / 2;
    const cy = lay.rect.y + lay.rect.height / 2;
    for (const oid of state.overlays) {
      const o = this.doc.getNode(oid);
      if (!o) continue;
      const bb = transformRect(this.doc.getWorldMatrix(oid), { x: 0, y: 0, width: o.width, height: o.height });
      const z = lay.zoom;
      const m: Layout['base'] = [z, 0, 0, z, cx - (bb.x + bb.width / 2) * z, cy - (bb.y + bb.height / 2) * z];
      out.push({ id: oid, m, box: { x: cx - (bb.width * z) / 2, y: cy - (bb.height * z) / 2, width: bb.width * z, height: bb.height * z } });
    }
    return out;
  }

  /** Interactions at a screen point: topmost overlay under it, else the base frame. */
  private hitsAt(p: Point, trigger: Interaction['trigger']): { list: Hit[]; outside: boolean } {
    const scenes = this.scenes();
    for (let i = scenes.length - 1; i >= 0; i--) {
      const s = scenes[i];
      const inside = p.x >= s.box.x && p.y >= s.box.y && p.x <= s.box.x + s.box.width && p.y <= s.box.y + s.box.height;
      if (!inside) {
        if (i > 0) continue; // outside an overlay: look further down
        return { list: [], outside: scenes.length > 1 };
      }
      const page = { x: (p.x - s.m[4]) / s.m[0], y: (p.y - s.m[5]) / s.m[3] };
      return { list: interactionsAt(this.doc, s.id, page, trigger), outside: false };
    }
    return { list: [], outside: false };
  }

  // ------------------------------------------------------------------ drawing

  private drawScene(ctx: CanvasRenderingContext2D, state: ProtoState = this.state): void {
    const dpr = this.dpr;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = STAGE_BG;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();
    const scenes = this.scenes(state);
    const base = scenes[0];
    if (!base) return;
    scenes.forEach((s, idx) => {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      const clip = idx === 0 ? s.box : scenes[0].box;
      ctx.rect(clip.x, clip.y, clip.width, clip.height);
      ctx.clip();
      if (idx > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.38)';
        ctx.fillRect(clip.x, clip.y, clip.width, clip.height);
      }
      renderScene(ctx, this.doc, [s.id], { matrix: s.m, pixelRatio: dpr, background: null });
      ctx.restore();
    });
  }

  draw(): void {
    if (this.destroyed || this.anim) return;
    const ctx = this.canvas.getContext('2d');
    if (ctx) this.drawScene(ctx);
  }

  private snapshot(): HTMLCanvasElement | null {
    if (!this.state.frameId) return null;
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    this.drawScene(ctx);
    return c;
  }

  private tick = (): void => {
    const a = this.anim;
    if (!a || this.destroyed) return;
    const raw = (performance.now() - a.t0) / Math.max(1, a.transition.durationMs);
    if (raw >= 1) {
      this.finishAnimation();
      return;
    }
    this.composite(a, ease(a.transition.easing, raw));
    this.raf = requestAnimationFrame(this.tick);
  };

  private composite(a: Animation, p: number): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const f = transitionFrame(a.transition.type, p);
    const dpr = this.dpr;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = STAGE_BG;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.beginPath();
    ctx.rect(a.clip.x * dpr, a.clip.y * dpr, a.clip.width * dpr, a.clip.height * dpr);
    ctx.clip();
    const cw = a.clip.width * dpr;
    const ch = a.clip.height * dpr;
    const put = (img: HTMLCanvasElement, off: { x: number; y: number }, alpha: number) => {
      ctx.globalAlpha = alpha;
      ctx.drawImage(img, off.x * cw, off.y * ch);
    };
    if (f.incomingOnTop) {
      put(a.from, f.outgoing, 1);
      put(a.to, f.incoming, f.incomingAlpha);
    } else {
      put(a.to, f.incoming, f.incomingAlpha);
      put(a.from, f.outgoing, 1);
    }
    ctx.restore();
  }

  private finishAnimation(): void {
    this.cancelAnimation();
    this.draw();
  }

  private cancelAnimation(): void {
    cancelAnimationFrame(this.raf);
    this.anim = null;
  }
}

function backInteraction(): Interaction {
  return {
    id: 'back',
    trigger: 'click',
    delayMs: 0,
    action: 'back',
    destinationId: null,
    url: null,
    transition: { type: 'dissolve', durationMs: 250, easing: 'ease-out' },
  };
}

type M = [number, number, number, number, number, number];
function multiplyM(a: M, b: M): M {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
