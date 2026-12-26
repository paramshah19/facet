// Bottom-right: zoom out / in pill (the % opens zoom options) and the round help button.
import { useRef, useState } from 'react';
import { zoomTo, zoomToFit, zoomToSelection } from '../../editor/engine/actions';
import { stepZoom } from '../../editor/engine/viewport';
import { useEditor } from '../../editor/state/store';
import { useDismiss } from '../../editor/ui/hooks';
import { useBoardUi } from './boardUi';
import { IconHelp, IconMinus, IconPlus } from './icons';
import { zoomLabel } from './logic';
import { MenuList, Tip } from './primitives';

export function ZoomControls() {
  const zoom = useEditor((s) => s.viewport.zoom);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(open, close, ref);
  return (
    <div className="jam-br" ref={ref}>
      <div className="jam-zoompill">
        <Tip label="Zoom out" kbd="-">
          <button type="button" className="jam-zbtn jam-zbtn--l" aria-label="Zoom out" onClick={() => zoomTo(stepZoom(zoom, -1))}>
            <IconMinus size={24} />
          </button>
        </Tip>
        <Tip label="Zoom in" kbd="+">
          <button type="button" className="jam-zbtn jam-zbtn--r" aria-label="Zoom in" onClick={() => zoomTo(stepZoom(zoom, 1))}>
            <IconPlus size={24} />
          </button>
        </Tip>
      </div>
      <Tip label="Help and shortcuts">
        <button type="button" className="jam-help" aria-label="Help" onClick={() => useBoardUi.getState().set({ shortcutsOpen: true })}>
          <IconHelp size={24} />
        </button>
      </Tip>
      <button type="button" className="jam-zoomlabel" aria-label={`Zoom ${zoomLabel(zoom)}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="zoom-label">
        {zoomLabel(zoom)}
      </button>
      {open && (
        <div className="jam-pop jam-pop--top jam-pop--end jam-zoompop" role="menu" aria-label="Zoom">
          <MenuList
            onDone={close}
            items={[
              { label: 'Zoom to fit', kbd: 'Shift+1', onSelect: () => zoomToFit() },
              { label: 'Zoom to selection', kbd: 'Shift+2', onSelect: () => zoomToSelection() },
              'sep',
              { label: 'Zoom to 50%', onSelect: () => zoomTo(0.5) },
              { label: 'Zoom to 100%', kbd: 'Shift+0', onSelect: () => zoomTo(1) },
              { label: 'Zoom to 200%', onSelect: () => zoomTo(2) },
            ]}
          />
        </div>
      )}
    </div>
  );
}
