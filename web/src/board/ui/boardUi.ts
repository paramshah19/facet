// UI-only state of the board chrome (kept out of the editor store, which the engine owns).
import { create } from 'zustand';
import { STICKY_COLORS } from './logic';

export interface BoardUiState {
  /** Colour new sticky notes are created with (the engine reads this when the sticky tool places one). */
  stickyColor: string;
  commentsOpen: boolean;
  shortcutsOpen: boolean;
  set(p: Partial<BoardUiState>): void;
}

export const useBoardUi = create<BoardUiState>((set) => ({
  stickyColor: STICKY_COLORS[0].hex,
  commentsOpen: false,
  shortcutsOpen: false,
  set: (p) => set(p),
}));
