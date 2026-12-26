// Editor UI state (everything that is NOT the document itself). The document lives in FacetDoc.
// Owned by the editor-engine workstream; other workstreams may add fields in clearly marked sections.
import { create } from 'zustand';
import type { BoardShapeType, FacetDoc, FileMeta } from '@facet/shared';

export type Tool =
  | 'move'
  | 'scale'
  | 'hand'
  | 'frame'
  | 'rectangle'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'polygon'
  | 'star'
  | 'pen'
  | 'pencil'
  | 'text'
  | 'image'
  | 'comment'
  // ---- whiteboard tools (board engine) ----
  | 'sticky'
  | 'shape'
  | 'connector'
  | 'section'
  | 'marker';

/** Screen ↔ page mapping: screenX = pageX * zoom + x, screenY = pageY * zoom + y. */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export type SaveStatus = 'loading' | 'saved' | 'saving' | 'unsaved' | 'offline' | 'error';
export type RightPanelTab = 'design' | 'prototype' | 'comments';
export type LeftPanelTab = 'layers' | 'assets';

export interface EditorState {
  fileId: string | null;
  file: FileMeta | null;
  doc: FacetDoc | null;
  /** Bumped on every document change so React components re-render. */
  docVersion: number;
  readOnly: boolean;
  saveStatus: SaveStatus;

  pageId: string | null;
  selection: string[];
  hoverId: string | null;
  tool: Tool;
  /** Keep the current tool after drawing (double-click or toggled). */
  toolLocked: boolean;
  viewport: Viewport;
  /** Text node currently being edited inline. */
  editingTextId: string | null;
  /** Vector node in path-edit mode. */
  editingVectorId: string | null;
  /** Group/frame the user "entered" by double-click (selection scope). */
  focusContainerId: string | null;

  leftTab: LeftPanelTab;
  rightTab: RightPanelTab;
  showRulers: boolean;
  showPixelGrid: boolean;
  snapToObjects: boolean;
  snapToPixel: boolean;

  // ---- editor-engine UI state ----
  /** Open canvas/layers context menu (screen coords). */
  contextMenu: { x: number; y: number } | null;
  /** Layer whose name is being edited inline in the layers panel. */
  renamingId: string | null;
  /** Canvas element size in CSS px (for zoom-to-fit etc.). */
  canvasSize: { width: number; height: number };
  /** Remembered viewport per page id. */
  pageViewports: Record<string, Viewport>;

  // ---- board engine UI state ----
  /** True while a BoardCanvas is mounted (hides design-only chrome such as size pills). */
  boardMode: boolean;
  /** Shape created by the shape tool. */
  boardShapeType: BoardShapeType;
  /**
   * Set when a connector is dropped on empty canvas: the UI shows the shape picker there.
   * x/y are canvas-relative CSS px; clientX/clientY are window coordinates.
   */
  shapePicker: { x: number; y: number; connectorId: string; clientX?: number; clientY?: number } | null;

  // ---- actions ----
  setDoc(doc: FacetDoc | null, file?: FileMeta | null): void;
  setPage(pageId: string): void;
  setSelection(ids: string[]): void;
  setHover(id: string | null): void;
  setTool(tool: Tool, locked?: boolean): void;
  setViewport(v: Partial<Viewport>): void;
  setEditingText(id: string | null): void;
  setEditingVector(id: string | null): void;
  setFocusContainer(id: string | null): void;
  setSaveStatus(s: SaveStatus): void;
  set(partial: Partial<EditorState>): void;
}

export const useEditor = create<EditorState>((set) => ({
  fileId: null,
  file: null,
  doc: null,
  docVersion: 0,
  readOnly: false,
  saveStatus: 'loading',

  pageId: null,
  selection: [],
  hoverId: null,
  tool: 'move',
  toolLocked: false,
  viewport: { x: 0, y: 0, zoom: 1 },
  editingTextId: null,
  editingVectorId: null,
  focusContainerId: null,

  leftTab: 'layers',
  rightTab: 'design',
  showRulers: false,
  showPixelGrid: true,
  snapToObjects: true,
  snapToPixel: true,

  contextMenu: null,
  renamingId: null,
  canvasSize: { width: 800, height: 600 },
  pageViewports: {},

  boardMode: false,
  boardShapeType: 'square',
  shapePicker: null,

  setDoc: (doc, file = null) =>
    set({
      doc,
      file,
      fileId: file?.id ?? null,
      readOnly: file ? file.role === 'viewer' : false,
      pageId: doc?.getPages()[0]?.id ?? null,
      selection: [],
      hoverId: null,
      editingTextId: null,
      editingVectorId: null,
      focusContainerId: null,
      pageViewports: {},
      docVersion: doc?.version ?? 0,
    }),
  setPage: (pageId) =>
    set((s) => ({
      pageId,
      selection: [],
      hoverId: null,
      editingTextId: null,
      editingVectorId: null,
      focusContainerId: null,
      pageViewports: s.pageId ? { ...s.pageViewports, [s.pageId]: s.viewport } : s.pageViewports,
      viewport: s.pageViewports[pageId] ?? s.viewport,
    })),
  setSelection: (selection) => set({ selection }),
  setHover: (hoverId) => set({ hoverId }),
  setTool: (tool, locked = false) => set({ tool, toolLocked: locked }),
  setViewport: (v) => set((s) => ({ viewport: { ...s.viewport, ...v } })),
  setEditingText: (editingTextId) => set({ editingTextId }),
  setEditingVector: (editingVectorId) => set({ editingVectorId }),
  setFocusContainer: (focusContainerId) => set({ focusContainerId }),
  setSaveStatus: (saveStatus) => set({ saveStatus }),
  set: (partial) => set(partial),
}));

/** Non-React access for engine code (event handlers, render loop). */
export const editor = {
  get: () => useEditor.getState(),
  doc: (): FacetDoc => {
    const d = useEditor.getState().doc;
    if (!d) throw new Error('no document loaded');
    return d;
  },
};
