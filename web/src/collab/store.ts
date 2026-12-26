// UI state owned by the collaboration workstream (kept out of the editor store on purpose).
import { create } from 'zustand';
import type { PresenceState, Role } from '@facet/shared';

export interface Peer extends PresenceState {
  /** Yjs awareness client id (one user can have several tabs). */
  clientId: number;
  updatedAt: number;
}

export interface CommentComposer {
  pageId: string;
  nodeId: string | null;
  /** Node-relative when nodeId is set, page coordinates otherwise. */
  x: number;
  y: number;
  /** Same point in page coordinates (to place the composer). */
  px: number;
  py: number;
}

export interface CollabState {
  connected: boolean;
  synced: boolean;
  role: Role | null;
  /** Server refused us for good (close code), e.g. 4403 access removed. */
  fatal: number | null;
  peers: Peer[];
  /** Client id of this tab, to tell own awareness state apart. */
  selfClientId: number | null;
  /** User id being followed. */
  followingId: string | null;

  shareOpen: boolean;
  historyOpen: boolean;
  /** Open comment thread (root comment id). */
  activeThreadId: string | null;
  composer: CommentComposer | null;
  /** Show resolved threads as pins on the canvas. */
  showResolved: boolean;
  /** Short message shown over the canvas (e.g. viewers cannot comment). */
  notice: string | null;
  set(partial: Partial<CollabState>): void;
}

export const useCollab = create<CollabState>((set) => ({
  connected: false,
  synced: false,
  role: null,
  fatal: null,
  peers: [],
  selfClientId: null,
  followingId: null,
  shareOpen: false,
  historyOpen: false,
  activeThreadId: null,
  composer: null,
  showResolved: false,
  notice: null,
  set: (partial) => set(partial),
}));

export function resetCollab(): void {
  useCollab.setState({
    connected: false,
    synced: false,
    role: null,
    fatal: null,
    peers: [],
    selfClientId: null,
    followingId: null,
    activeThreadId: null,
    composer: null,
  });
}
