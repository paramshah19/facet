// Typed access to the pieces the Board engine adds to the editor store / exports.
// Until the engine ships them, everything degrades to a no-op so the chrome can be developed alone.
import type { BoardShapeType } from '@facet/shared';
import { useEditor } from '../../editor/state/store';

export type BoardTool = 'move' | 'hand' | 'marker' | 'sticky' | 'shape' | 'connector' | 'text' | 'section' | 'comment';

/** Where the engine wants the shape picker (screen coordinates inside the canvas) and which connector it is for. */
export interface ShapePickerState {
  x: number;
  y: number;
  connectorId: string;
  clientX?: number;
  clientY?: number;
}

interface BoardStoreExtras {
  boardShapeType?: BoardShapeType;
  shapePicker?: ShapePickerState | null;
}

export function boardState(): BoardStoreExtras {
  return useEditor.getState() as unknown as BoardStoreExtras;
}

export function useBoardExtras<T>(pick: (s: BoardStoreExtras) => T): T {
  return useEditor((s) => pick(s as unknown as BoardStoreExtras));
}

export function setBoardState(p: BoardStoreExtras): void {
  useEditor.setState(p as never);
}

export function setTool(tool: BoardTool): void {
  useEditor.getState().setTool(tool as never);
}

export function setShapePicker(v: ShapePickerState | null): void {
  setBoardState({ shapePicker: v });
}

type CreateConnected = (connectorId: string, shapeType: BoardShapeType) => unknown;
const engineModules = import.meta.glob(['../engine/**/*.{ts,tsx}', '!../engine/**/*.test.*']);
let cached: CreateConnected | null | undefined;

/** Engine export `createConnectedShape(connectorId, shapeType)`; null when the engine has not shipped it yet. */
export async function loadCreateConnectedShape(): Promise<CreateConnected | null> {
  if (cached !== undefined) return cached;
  for (const load of Object.values(engineModules)) {
    const mod = (await load()) as { createConnectedShape?: CreateConnected };
    if (typeof mod.createConnectedShape === 'function') {
      cached = mod.createConnectedShape;
      return cached;
    }
  }
  return null; // not cached: the engine may appear later in dev
}
