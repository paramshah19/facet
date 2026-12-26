// Bottom toolbar: exact FigJam order and sizes.
import { useRef, useState, type ReactNode } from 'react';
import type { BoardShapeType } from '@facet/shared';
import { runCommand } from '../../editor/commands';
import { deleteSelection, duplicateSelection, reorderSelection, selectAll } from '../../editor/engine/actions';
import { useEditor } from '../../editor/state/store';
import { useDismiss } from '../../editor/ui/hooks';
import { useBoardUi } from './boardUi';
import { setBoardState, setTool, useBoardExtras, type BoardTool } from './engineBridge';
import {
  ALL_SHAPES,
  GlyphMarker,
  GlyphShapes,
  GlyphSticky,
  IconActions,
  IconComment,
  IconHand,
  IconLineCurved,
  IconPlus,
  IconSection,
  IconSelect,
  IconStamp,
  IconTable,
  IconText,
  SHAPE_LABELS,
  ShapeGlyph,
} from './icons';
import { STICKY_COLORS } from './logic';
import { Drop, MenuList, Tip } from './primitives';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function ToolBtn({ tool, label, kbd, children }: { tool: BoardTool; label: string; kbd?: string; children: ReactNode }) {
  const active = useEditor((s) => (s.tool as string) === tool);
  return (
    <Tip label={label} kbd={kbd}>
      <button type="button" className="jam-tool" aria-label={label} aria-pressed={active} data-tool={tool} data-active={active || undefined} onClick={() => setTool(tool)}>
        {children}
      </button>
    </Tip>
  );
}

/** A tool the engine does not implement yet: shown (FigJam order) but honestly disabled. */
function Soon({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tip label={`${label} (not available yet)`}>
      <button type="button" className="jam-tool" aria-label={label} aria-disabled="true" data-soon onClick={(e) => e.preventDefault()}>
        {children}
      </button>
    </Tip>
  );
}

function Drawer({
  label,
  kbd,
  tool,
  className,
  glyph,
  popover,
}: {
  label: string;
  kbd: string;
  tool: BoardTool;
  className: string;
  glyph: ReactNode;
  popover?: (close: () => void) => ReactNode;
}) {
  const active = useEditor((s) => (s.tool as string) === tool);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(open, close, ref);
  return (
    <div className="jam-drawerwrap" ref={ref}>
      <Tip label={label} kbd={kbd}>
        <button
          type="button"
          className={`jam-drawer ${className}`}
          aria-label={label}
          aria-pressed={active}
          aria-haspopup={popover ? 'true' : undefined}
          aria-expanded={popover ? open : undefined}
          data-tool={tool}
          data-active={active || undefined}
          onClick={() => {
            setTool(tool);
            if (popover) setOpen((o) => (active ? !o : true));
          }}
        >
          {glyph}
        </button>
      </Tip>
      {open && popover && (
        <div className="jam-pop jam-pop--top jam-pop--center" role="group" aria-label={`${label} options`}>
          {popover(close)}
        </div>
      )}
    </div>
  );
}

function Div() {
  return <span className="jam-bdiv" role="separator" aria-orientation="vertical" />;
}

export function BottomToolbar() {
  const readOnly = useEditor((s) => s.readOnly);
  const shapeType = useBoardExtras((s) => s.boardShapeType) ?? 'square';
  const stickyColor = useBoardUi((s) => s.stickyColor);
  const commentsOpen = useBoardUi((s) => s.commentsOpen);

  return (
    <nav className="jam-bottom" aria-label="Board tools" data-readonly={readOnly || undefined}>
      <ToolBtn tool="move" label="Select" kbd="V">
        <IconSelect />
      </ToolBtn>
      <ToolBtn tool="hand" label="Hand" kbd="H">
        <IconHand />
      </ToolBtn>
      <Div />
      <Drawer label="Marker" kbd="M" tool="marker" className="jam-drawer--marker" glyph={<GlyphMarker />} />
      <Drawer
        label="Sticky note"
        kbd="S"
        tool="sticky"
        className="jam-drawer--sticky"
        glyph={
          <span className="jam-stickyglyph" style={{ ['--sticky' as string]: stickyColor }}>
            <GlyphSticky />
          </span>
        }
        popover={(close) => (
          <div className="jam-stickypop" role="group" aria-label="Sticky colour">
            {STICKY_COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                className="jam-sw jam-sw--lg"
                aria-label={`${c.name} sticky`}
                aria-pressed={stickyColor === c.hex}
                title={c.name}
                style={{ background: c.hex }}
                onClick={() => {
                  useBoardUi.getState().set({ stickyColor: c.hex });
                  setTool('sticky');
                  close();
                }}
              />
            ))}
          </div>
        )}
      />
      <Drawer
        label="Shapes and connectors"
        kbd="O"
        tool="shape"
        className="jam-drawer--shapes"
        glyph={<GlyphShapes />}
        popover={(close) => (
          <div className="jam-shapepop">
            <div className="jam-shapegrid" role="group" aria-label="Shapes">
              {ALL_SHAPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="jam-shapebtn"
                  aria-label={SHAPE_LABELS[t]}
                  aria-pressed={shapeType === t}
                  title={SHAPE_LABELS[t]}
                  onClick={() => {
                    setBoardState({ boardShapeType: t as BoardShapeType });
                    setTool('shape');
                    close();
                  }}
                >
                  <ShapeGlyph type={t} />
                </button>
              ))}
            </div>
            <div className="jam-sep-h" />
            <button
              type="button"
              className="jam-li"
              aria-label="Connector"
              onClick={() => {
                setTool('connector');
                close();
              }}
            >
              <span className="jam-li-icon">
                <IconLineCurved size={18} />
              </span>
              <span className="jam-li-label">Connector</span>
              <span className="jam-li-kbd">Shift+C</span>
            </button>
          </div>
        )}
      />
      <Div />
      <ToolBtn tool="text" label="Text" kbd="T">
        <IconText />
      </ToolBtn>
      <ToolBtn tool="section" label="Section" kbd="Shift+S">
        <IconSection />
      </ToolBtn>
      <Soon label="Table">
        <IconTable />
      </Soon>
      <Soon label="Stamp">
        <IconStamp />
      </Soon>
      <ToolBtn tool="comment" label="Comment" kbd="C">
        <IconComment />
      </ToolBtn>
      <Drop
        label="Actions"
        side="top"
        align="center"
        trigger={<IconActions />}
        render={(close) => (
          <MenuList
            onDone={close}
            items={[
              { label: 'Select all', kbd: isMac ? '⌘A' : 'Ctrl+A', onSelect: () => selectAll() },
              { label: 'Duplicate', kbd: isMac ? '⌘D' : 'Ctrl+D', onSelect: () => duplicateSelection() },
              { label: 'Bring to front', onSelect: () => reorderSelection('front') },
              { label: 'Send to back', onSelect: () => reorderSelection('back') },
              'sep',
              { label: 'Delete', kbd: 'Del', onSelect: () => deleteSelection() },
            ]}
          />
        )}
      />
      <Drop
        label="More"
        side="top"
        align="end"
        className="jam-more"
        trigger={<IconPlus />}
        render={(close) => (
          <MenuList
            onDone={close}
            items={[
              { label: commentsOpen ? 'Hide comments panel' : 'Show comments panel', onSelect: () => useBoardUi.getState().set({ commentsOpen: !commentsOpen }) },
              { label: 'Version history', onSelect: () => void runCommand('file.history') },
              { label: 'Keyboard shortcuts', onSelect: () => useBoardUi.getState().set({ shortcutsOpen: true }) },
            ]}
          />
        )}
      />
    </nav>
  );
}
