// The canvas element plus everything layered over it: collaboration overlays, inline text editor
// and the context menu. Creates the CanvasController and the keyboard/clipboard handlers.
import { useEffect, useRef } from 'react';
import { CanvasOverlays } from '../../collab';
import { CanvasController } from '../engine/controller';
import { startClipboardHandlers, startKeyboard } from '../engine/editorCommands';
import { useEditor } from '../state/store';
import { Rulers } from './Rulers';
import { TextEditor } from './TextEditor';
import { ContextMenu } from './ContextMenu';

let activeController: CanvasController | null = null;
/** The running controller (for tests and debugging); null when no editor is mounted. */
export function getController(): CanvasController | null {
  return activeController;
}

export function CanvasView() {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tool = useEditor((s) => s.tool);
  const showRulers = useEditor((s) => s.showRulers);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const controller = new CanvasController(canvas, host);
    controller.start();
    activeController = controller;
    // registered after the controller so its Esc/Enter handling for the pen path wins
    const offKeys = startKeyboard(() => controller.isBusy());
    const offClip = startClipboardHandlers();
    return () => {
      offKeys();
      offClip();
      controller.destroy();
      if (activeController === controller) activeController = null;
    };
  }, []);

  return (
    <div className="ed-canvas" ref={hostRef} data-tool={tool} tabIndex={-1}>
      <canvas ref={canvasRef} className="ed-canvas-el" aria-label="Design canvas" />
      <div className="ed-overlays">
        <CanvasOverlays />
      </div>
      {showRulers && <Rulers />}
      <TextEditor />
      <ContextMenu />
    </div>
  );
}
