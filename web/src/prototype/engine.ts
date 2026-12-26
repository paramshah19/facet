// Prototype playback logic, free of DOM and React so it can be unit tested.
// State = the frame being shown, a history for Back, and the stack of open overlays.
import {
  FRAME_LIKE_TYPES,
  newId,
  type FacetDoc,
  type Interaction,
  type InteractionTrigger,
  type Point,
  type SceneNode,
  type TransitionType,
} from '@facet/shared';
import { hitChain } from '../editor/engine/hitTest';

export type Easing = Interaction['transition']['easing'];
export interface Transition {
  type: TransitionType;
  durationMs: number;
  easing: Easing;
}

export interface HistoryEntry {
  frameId: string;
  /** How we arrived at the next entry (used to play the reverse when going back). */
  via: Transition | null;
}

export interface ProtoState {
  frameId: string | null;
  history: HistoryEntry[];
  overlays: string[];
}

/** Result of running an interaction: what to show next and how to animate it. */
export type Step =
  | { kind: 'none' }
  | { kind: 'navigate'; state: ProtoState; transition: Transition }
  | { kind: 'overlay'; state: ProtoState; transition: Transition; opened: string | null }
  | { kind: 'url'; url: string };

export const INSTANT: Transition = { type: 'instant', durationMs: 0, easing: 'linear' };

export function isFrameLike(n: SceneNode | undefined): n is SceneNode {
  return !!n && FRAME_LIKE_TYPES.has(n.type);
}

/** Frames that can be a prototype screen: top-level frame-like children of each page. */
export function listScreens(doc: FacetDoc): { page: SceneNode; frames: SceneNode[] }[] {
  return doc
    .getPages()
    .map((page) => ({ page, frames: doc.getChildren(page.id).filter((n) => isFrameLike(n) && n.visible) }))
    .filter((g) => g.frames.length > 0);
}

/** Where playback starts: the requested frame, else the first page's flow start, else the first screen. */
export function startFrame(doc: FacetDoc, requested?: string | null): string | null {
  if (requested && isFrameLike(doc.getNode(requested))) return requested;
  for (const page of doc.getPages()) {
    const id = page.flowStartId;
    if (id && isFrameLike(doc.getNode(id))) return id;
  }
  return listScreens(doc)[0]?.frames[0]?.id ?? null;
}

export function initialState(frameId: string | null): ProtoState {
  return { frameId, history: [], overlays: [] };
}

/** Only web links may be opened from a prototype (no javascript:, data:, file:). */
export function isSafeUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

const REVERSE: Record<TransitionType, TransitionType> = {
  instant: 'instant',
  dissolve: 'dissolve',
  'smart-animate': 'smart-animate',
  'slide-left': 'slide-right',
  'slide-right': 'slide-left',
  'slide-up': 'slide-down',
  'slide-down': 'slide-up',
  'push-left': 'push-right',
  'push-right': 'push-left',
};

export function reverseTransition(t: Transition): Transition {
  return { ...t, type: REVERSE[t.type] };
}

/** Smart animate is not implemented; it plays as a dissolve. */
export function effectiveType(t: TransitionType): TransitionType {
  return t === 'smart-animate' ? 'dissolve' : t;
}

/** Runs one interaction against the current state. `sourceId` is the node that carries it. */
export function runInteraction(doc: FacetDoc, state: ProtoState, i: Interaction, sourceId: string): Step {
  const t: Transition = { type: i.transition?.type ?? 'instant', durationMs: i.transition?.durationMs ?? 0, easing: i.transition?.easing ?? 'ease-out' };
  switch (i.action) {
    case 'navigate': {
      const dest = i.destinationId ? doc.getNode(i.destinationId) : undefined;
      if (!isFrameLike(dest)) return { kind: 'none' };
      if (dest.id === state.frameId && !state.overlays.length) return { kind: 'none' };
      const history = state.frameId ? [...state.history, { frameId: state.frameId, via: t }] : state.history;
      return { kind: 'navigate', state: { frameId: dest.id, history, overlays: [] }, transition: t };
    }
    case 'back': {
      if (state.overlays.length) {
        // Back closes the top overlay first (as in Figma)
        return { kind: 'overlay', state: { ...state, overlays: state.overlays.slice(0, -1) }, transition: t, opened: null };
      }
      const prev = state.history[state.history.length - 1];
      if (!prev || !isFrameLike(doc.getNode(prev.frameId))) return { kind: 'none' };
      return {
        kind: 'navigate',
        state: { frameId: prev.frameId, history: state.history.slice(0, -1), overlays: [] },
        transition: reverseTransition(prev.via ?? t),
      };
    }
    case 'open-overlay': {
      const dest = i.destinationId ? doc.getNode(i.destinationId) : undefined;
      if (!isFrameLike(dest) || state.overlays.includes(dest.id) || dest.id === state.frameId) return { kind: 'none' };
      return { kind: 'overlay', state: { ...state, overlays: [...state.overlays, dest.id] }, transition: t, opened: dest.id };
    }
    case 'close-overlay': {
      if (!state.overlays.length) return { kind: 'none' };
      // close the overlay that contains the source node, else the top one
      const owner = [...state.overlays].reverse().find((o) => o === sourceId || doc.isAncestor(o, sourceId));
      const closing = owner ?? state.overlays[state.overlays.length - 1];
      return { kind: 'overlay', state: { ...state, overlays: state.overlays.filter((o) => o !== closing) }, transition: t, opened: null };
    }
    case 'open-url':
      return isSafeUrl(i.url) ? { kind: 'url', url: i.url! } : { kind: 'none' };
    default:
      return { kind: 'none' }; // scroll-to: not supported in the viewer
  }
}

export interface Hit {
  /** The node carrying the interaction. */
  nodeId: string;
  interaction: Interaction;
}

/**
 * Interactions fired by `trigger` at a page point, inside `rootId` (a frame). The deepest node under
 * the point wins; if it has none, ancestors up to the frame are tried (like Figma, a click on a text
 * inside a button triggers the button).
 */
export function interactionsAt(doc: FacetDoc, rootId: string, point: Point, trigger: InteractionTrigger): Hit[] {
  const root = doc.getNode(rootId);
  if (!root) return [];
  const chain = hitChain(doc, rootId, point, { includeLocked: true, tolerance: 0 }, doc.getWorldMatrix(rootId)) ?? [];
  const path = [rootId, ...chain];
  for (let k = path.length - 1; k >= 0; k--) {
    const n = doc.getNode(path[k]);
    const hits = (n?.interactions ?? []).filter((i) => i.trigger === trigger).map((interaction) => ({ nodeId: n!.id, interaction }));
    if (hits.length) return hits;
  }
  return [];
}

/** Nodes in a frame's subtree that carry interactions, in page order (for the hotspot hints). */
export function interactiveNodes(doc: FacetDoc, rootId: string): SceneNode[] {
  return [rootId, ...doc.getDescendantIds(rootId)]
    .map((id) => doc.getNode(id))
    .filter((n): n is SceneNode => !!n && n.visible && !!n.interactions?.length);
}

/** `after-delay` interactions inside a frame, to schedule when it appears. */
export function delayedInteractions(doc: FacetDoc, rootId: string): Hit[] {
  const out: Hit[] = [];
  for (const n of interactiveNodes(doc, rootId))
    for (const interaction of n.interactions ?? []) if (interaction.trigger === 'after-delay') out.push({ nodeId: n.id, interaction });
  return out;
}

/** Easing function for t in 0..1. */
export function ease(e: Easing, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  switch (e) {
    case 'ease-in':
      return x * x * x;
    case 'ease-out':
      return 1 - (1 - x) ** 3;
    case 'ease-in-out':
      return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
    default:
      return x;
  }
}

/**
 * Where the incoming and outgoing scenes sit at progress `p` (already eased) for a transition,
 * as fractions of the stage size. `incomingAlpha` is used by dissolves.
 */
export function transitionFrame(type: TransitionType, p: number): {
  incoming: { x: number; y: number };
  outgoing: { x: number; y: number };
  incomingAlpha: number;
  /** Incoming scene is drawn above the outgoing one. */
  incomingOnTop: boolean;
} {
  const t = effectiveType(type);
  switch (t) {
    case 'slide-left':
      return { incoming: { x: 1 - p, y: 0 }, outgoing: { x: 0, y: 0 }, incomingAlpha: 1, incomingOnTop: true };
    case 'slide-right':
      return { incoming: { x: -(1 - p), y: 0 }, outgoing: { x: 0, y: 0 }, incomingAlpha: 1, incomingOnTop: true };
    case 'slide-up':
      return { incoming: { x: 0, y: 1 - p }, outgoing: { x: 0, y: 0 }, incomingAlpha: 1, incomingOnTop: true };
    case 'slide-down':
      return { incoming: { x: 0, y: -(1 - p) }, outgoing: { x: 0, y: 0 }, incomingAlpha: 1, incomingOnTop: true };
    case 'push-left':
      return { incoming: { x: 1 - p, y: 0 }, outgoing: { x: -p, y: 0 }, incomingAlpha: 1, incomingOnTop: true };
    case 'push-right':
      return { incoming: { x: -(1 - p), y: 0 }, outgoing: { x: p, y: 0 }, incomingAlpha: 1, incomingOnTop: true };
    case 'dissolve':
      return { incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 }, incomingAlpha: p, incomingOnTop: true };
    default:
      return { incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 }, incomingAlpha: 1, incomingOnTop: true };
  }
}

// ------------------------------------------------------------------------------------------------
// editing helpers shared with the panel

export const TRANSITION_LABEL: Record<TransitionType, string> = {
  instant: 'Instant',
  dissolve: 'Dissolve',
  'smart-animate': 'Smart animate (plays as dissolve)',
  'slide-left': 'Slide in from right',
  'slide-right': 'Slide in from left',
  'slide-up': 'Slide in from bottom',
  'slide-down': 'Slide in from top',
  'push-left': 'Push left',
  'push-right': 'Push right',
};

export function newInteraction(partial: Partial<Interaction> = {}): Interaction {
  return {
    id: newId(),
    trigger: 'click',
    delayMs: 800,
    action: 'navigate',
    destinationId: null,
    url: null,
    transition: { type: 'dissolve', durationMs: 300, easing: 'ease-out' },
    ...partial,
  };
}
