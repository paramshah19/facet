// The whiteboard canvas: the design CanvasController (viewport, selection, move, resize, marquee,
// undo) plus the board interaction layer, board background, connector following, shortcuts,
// clipboard and inline text editing. The Board UI mounts <BoardCanvas /> inside its layout and
// renders the surrounding chrome. Exports used by the UI: `createConnectedShape` (picker choice),
// `cancelShapePicker`, `BOARD_SHAPE_INFO`, `getBoardController`.
import { useEffect, useRef } from 'react';
import { CanvasOverlays } from '../collab';
import { useAuth } from '../app/auth';
import { CanvasController } from '../editor/engine/controller';
import { startNormalizer } from '../editor/engine/normalize';
import { TextEditor } from '../editor/ui/TextEditor';
import { useEditor } from '../editor/state/store';
import { BoardInteraction } from './engine/interaction';
import { BoardTextEditor, BOARD_TEXT_TYPES } from './engine/BoardTextEditor';
import { renderBoardBackground } from './engine/draw';
import { startBoardKeyboard } from './engine/keyboard';
import { startBoardClipboard } from './engine/clipboard';
import { startConnectorSync } from './engine/connectors';
import { setAuthorName } from './engine/actions';
import './BoardCanvas.css';

export { createConnectedShape, cancelShapePicker } from './engine/actions';
export { BOARD_SHAPE_INFO } from './engine/shapeGeometry';
export { renderBoardBackground } from './engine/draw';

let active: CanvasController | null = null;
/** The running controller (tests and debugging); null when no board is mounted. */
export function getBoardController(): CanvasController | null {
  return active;
}

export function BoardCanvas() {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tool = useEditor((s) => s.tool);
  const doc = useEditor((s) => s.doc);
  const editingType = useEditor((s) => (s.editingTextId && s.doc ? s.doc.getNode(s.editingTextId)?.type : undefined));
  const { user } = useAuth();

  useEffect(() => setAuthorName(user?.name ?? ''), [user]);

  // keep connectors glued, and text boxes fitted, for every local edit
  useEffect(() => {
    if (!doc) return;
    const offSync = startConnectorSync(doc);
    const offNorm = startNormalizer(doc);
    return () => {
      offSync();
      offNorm();
    };
  }, [doc]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const root = document.documentElement;
    const prevSel = root.style.getPropertyValue('--selection');
    root.style.setProperty('--selection', '#0d99ff');
    useEditor.getState().set({ boardMode: true });
    const controller = new CanvasController(canvas, host);
    controller.backgroundPainter = (ctx, s, size, dpr) => renderBoardBackground(ctx, s.viewport, size, dpr);
    controller.start();
    const interaction = new BoardInteraction(host, canvas, controller);
    interaction.start();
    active = controller;
    const offKeys = startBoardKeyboard(() => controller.isBusy() || interaction.isBusy());
    const offClip = startBoardClipboard();
    return () => {
      offKeys();
      offClip();
      interaction.destroy();
      controller.destroy();
      if (active === controller) active = null;
      useEditor.getState().set({ boardMode: false, shapePicker: null });
      if (prevSel) root.style.setProperty('--selection', prevSel);
      else root.style.removeProperty('--selection');
    };
  }, []);

  return (
    <div className="bd-canvas" ref={hostRef} data-tool={tool} tabIndex={-1}>
      <canvas ref={canvasRef} className="bd-canvas-el" aria-label="Board canvas" />
      <div className="bd-overlays">
        <CanvasOverlays />
      </div>
      {editingType && BOARD_TEXT_TYPES.has(editingType) ? <BoardTextEditor /> : editingType === 'text' ? <TextEditor /> : null}
    </div>
  );
}
