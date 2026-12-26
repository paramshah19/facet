// Tool buttons. Related tools share one button with a drop-down (Figma style).
import { useRef, useState, type ReactElement } from 'react';
import { formatShortcut, getCommand } from '../commands';
import { useEditor, type Tool } from '../state/store';
import {
  IconArrow, IconCaretDown, IconComment, IconEllipse, IconFrame, IconHand, IconImage, IconLine, IconMove,
  IconPen, IconPencil, IconPolygon, IconRect, IconScale, IconStarShape, IconText,
} from './icons';
import { useCommands, useDismiss } from './hooks';

interface ToolDef {
  tool: Tool;
  label: string;
  icon: ReactElement;
}

const MOVE: ToolDef[] = [
  { tool: 'move', label: 'Move', icon: <IconMove /> },
  { tool: 'scale', label: 'Scale', icon: <IconScale /> },
];
const FRAME: ToolDef[] = [{ tool: 'frame', label: 'Frame', icon: <IconFrame /> }];
const SHAPES: ToolDef[] = [
  { tool: 'rectangle', label: 'Rectangle', icon: <IconRect /> },
  { tool: 'line', label: 'Line', icon: <IconLine /> },
  { tool: 'arrow', label: 'Arrow', icon: <IconArrow /> },
  { tool: 'ellipse', label: 'Ellipse', icon: <IconEllipse /> },
  { tool: 'polygon', label: 'Polygon', icon: <IconPolygon /> },
  { tool: 'star', label: 'Star', icon: <IconStarShape /> },
  { tool: 'image', label: 'Place image…', icon: <IconImage /> },
];
const PEN: ToolDef[] = [
  { tool: 'pen', label: 'Pen', icon: <IconPen /> },
  { tool: 'pencil', label: 'Pencil', icon: <IconPencil /> },
];
const TEXT: ToolDef[] = [{ tool: 'text', label: 'Text', icon: <IconText /> }];
const HAND: ToolDef[] = [{ tool: 'hand', label: 'Hand', icon: <IconHand /> }];

function shortcutFor(tool: Tool): string {
  const c = getCommand(`tool.${tool}`);
  return c?.shortcut ? formatShortcut(c.shortcut) : '';
}

function ToolGroup({ items, readOnly }: { items: ToolDef[]; readOnly: boolean }) {
  const current = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  const [last, setLast] = useState(items[0].tool);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  const active = items.find((i) => i.tool === current);
  const shown = active ?? items.find((i) => i.tool === last) ?? items[0];
  const disabled = readOnly && shown.tool !== 'move' && shown.tool !== 'hand';
  const pick = (t: Tool) => {
    setLast(t);
    setOpen(false);
    setTool(t);
  };
  const sc = shortcutFor(shown.tool);
  return (
    <div className="ed-toolgroup" ref={ref}>
      <button
        className="ed-tool"
        data-active={!!active}
        data-tool={shown.tool}
        aria-label={shown.label}
        aria-pressed={!!active}
        title={sc ? `${shown.label} (${sc})` : shown.label}
        disabled={disabled}
        onClick={() => pick(shown.tool)}
        onDoubleClick={() => setTool(shown.tool, true)}
      >
        {shown.icon}
      </button>
      {items.length > 1 && (
        <button
          className="ed-tool-caret"
          aria-label={`More ${shown.label} tools`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <IconCaretDown size={10} />
        </button>
      )}
      {open && (
        <div className="ed-menu ed-tool-menu" role="menu">
          {items.map((i) => (
            <button
              key={i.tool}
              role="menuitemradio"
              aria-checked={shown.tool === i.tool}
              className="ed-menu-item"
              disabled={readOnly && i.tool !== 'move'}
              onClick={() => pick(i.tool)}
            >
              <span className="ed-menu-icon">{i.icon}</span>
              <span className="ed-menu-label">{i.label}</span>
              <span className="ed-menu-kbd">{shortcutFor(i.tool)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Toolbar() {
  const readOnly = useEditor((s) => s.readOnly);
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  useCommands();
  const hasComment = !!getCommand('comment.tool') || tool === 'comment';
  return (
    <div className="ed-toolbar" role="toolbar" aria-label="Tools">
      <ToolGroup items={MOVE} readOnly={readOnly} />
      <ToolGroup items={FRAME} readOnly={readOnly} />
      <ToolGroup items={SHAPES} readOnly={readOnly} />
      <ToolGroup items={PEN} readOnly={readOnly} />
      <ToolGroup items={TEXT} readOnly={readOnly} />
      <ToolGroup items={HAND} readOnly={readOnly} />
      {hasComment && (
        <button
          className="ed-tool"
          data-active={tool === 'comment'}
          data-tool="comment"
          aria-label="Comment"
          aria-pressed={tool === 'comment'}
          title="Comment (C)"
          onClick={() => setTool('comment')}
        >
          <IconComment />
        </button>
      )}
    </div>
  );
}
