// Top bar: main menu, file name, tools, presence, zoom, save status, share and present.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { FileMeta } from '@facet/shared';
import { api } from '../../app/api';
import { FacetLogo } from '../../app/icons';
import { PresenceAvatars, ShareButton } from '../../collab';
import { formatShortcut, runCommand, type Command, type CommandGroup } from '../commands';
import { TOGGLE_STATE } from '../engine/editorCommands';
import { useEditor, type SaveStatus } from '../state/store';
import { IconBack, IconCaretDown, IconCheck, IconPlay } from './icons';
import { useCommands, useDismiss } from './hooks';
import { Toolbar } from './Toolbar';

const MENUS: { label: string; groups: CommandGroup[] }[] = [
  { label: 'File', groups: ['file'] },
  { label: 'Edit', groups: ['edit'] },
  { label: 'View', groups: ['view'] },
  { label: 'Object', groups: ['object', 'component', 'layout', 'text', 'plugin'] },
  { label: 'Arrange', groups: ['arrange'] },
];

function MenuItem({ cmd, onDone }: { cmd: Command; onDone: () => void }) {
  const disabled = !!cmd.enabled && !cmd.enabled();
  const checked = TOGGLE_STATE[cmd.id]?.();
  return (
    <button
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={checked}
      className="ed-menu-item"
      disabled={disabled}
      onClick={() => {
        onDone();
        runCommand(cmd.id);
      }}
    >
      <span className="ed-menu-icon">{checked ? <IconCheck size={12} /> : null}</span>
      <span className="ed-menu-label">{cmd.label}</span>
      {cmd.shortcut && <span className="ed-menu-kbd">{formatShortcut(cmd.shortcut)}</span>}
    </button>
  );
}

function MainMenu() {
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const commands = useCommands();
  const close = () => {
    setOpen(false);
    setSub(null);
  };
  useDismiss(open, close, ref);
  return (
    <div className="ed-mainmenu" ref={ref}>
      <button
        className="ed-iconbtn ed-logo"
        aria-label="Main menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <FacetLogo size={20} />
        <IconCaretDown size={10} />
      </button>
      {open && (
        <div className="ed-menu ed-main-dropdown" role="menu">
          <Link to="/" className="ed-menu-item" role="menuitem" onClick={close}>
            <span className="ed-menu-icon">
              <IconBack size={12} />
            </span>
            <span className="ed-menu-label">Back to files</span>
          </Link>
          <button
            role="menuitem"
            className="ed-menu-item"
            onClick={() => {
              close();
              (document.querySelector('.ed-filename') as HTMLElement | null)?.focus();
            }}
          >
            <span className="ed-menu-icon" />
            <span className="ed-menu-label">Rename file</span>
          </button>
          <div className="ed-menu-sep" role="separator" />
          {MENUS.map((m) => {
            const items = commands.filter((c) => m.groups.includes(c.group) && !c.hidden);
            if (!items.length) return null;
            return (
              <div key={m.label} className="ed-submenu-wrap" onMouseEnter={() => setSub(m.label)}>
                <button
                  className="ed-menu-item"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={sub === m.label}
                  onClick={() => setSub(sub === m.label ? null : m.label)}
                >
                  <span className="ed-menu-icon" />
                  <span className="ed-menu-label">{m.label}</span>
                  <span className="ed-menu-kbd">›</span>
                </button>
                {sub === m.label && (
                  <div className="ed-menu ed-submenu" role="menu" aria-label={m.label}>
                    {items.map((c, i) => (
                      <div key={c.id}>
                        {i > 0 && items[i - 1].group !== c.group && <div className="ed-menu-sep" role="separator" />}
                        <MenuItem cmd={c} onDone={close} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function FileName() {
  const file = useEditor((s) => s.file);
  const readOnly = useEditor((s) => s.readOnly);
  const [value, setValue] = useState(file?.name ?? '');
  const [error, setError] = useState(false);
  useEffect(() => setValue(file?.name ?? ''), [file?.name]);
  if (!file) return null;
  const commit = async () => {
    const name = value.trim();
    if (readOnly || !name || name === file.name) {
      setValue(file.name);
      return;
    }
    try {
      const res = await api.patch<{ file: FileMeta }>(`/files/${encodeURIComponent(file.id)}`, { name });
      useEditor.getState().set({ file: { ...file, ...res.file } });
      setError(false);
    } catch {
      setError(true);
      setValue(file.name);
    }
  };
  return (
    <input
      className="ed-filename"
      aria-label="File name"
      value={value}
      readOnly={readOnly}
      aria-invalid={error}
      spellCheck={false}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setValue(file.name);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

const STATUS_LABEL: Record<SaveStatus, string> = {
  loading: 'Loading…',
  saved: 'Saved',
  saving: 'Saving…',
  unsaved: 'Unsaved changes',
  offline: 'Offline, will retry',
  error: 'Save failed',
};

function ZoomControl() {
  const zoom = useEditor((s) => s.viewport.zoom);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const commands = useCommands();
  useDismiss(open, () => setOpen(false), ref);
  const ids = ['view.zoomIn', 'view.zoomOut', 'view.zoom100', 'view.zoomFit', 'view.zoomSelection'];
  const pct = zoom * 100;
  return (
    <div className="ed-zoom" ref={ref}>
      <button
        className="ed-zoom-btn"
        aria-label={`Zoom ${Math.round(pct)}%`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span data-testid="zoom-label">{pct >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10}%</span>
        <IconCaretDown size={10} />
      </button>
      {open && (
        <div className="ed-menu ed-zoom-menu" role="menu">
          {ids.map((id) => {
            const c = commands.find((x) => x.id === id);
            return c ? <MenuItem key={id} cmd={c} onDone={() => setOpen(false)} /> : null;
          })}
        </div>
      )}
    </div>
  );
}

export function TopBar({ collab }: { collab: { connected: boolean } | null }) {
  const fileId = useEditor((s) => s.fileId);
  const status = useEditor((s) => s.saveStatus);
  const readOnly = useEditor((s) => s.readOnly);
  // The realtime provider drives saveStatus (saving → saved on server ack); only override a stale
  // "saved" when the socket is down.
  const shown: SaveStatus = collab && !collab.connected && status === 'saved' ? 'offline' : status;
  const present = () => {
    if (!fileId) return;
    const s = useEditor.getState();
    const only = s.selection.length === 1 ? s.doc?.getNode(s.selection[0]) : null;
    const frame = only && (only.type === 'frame' || only.type === 'component') ? `?frame=${encodeURIComponent(only.id)}` : '';
    window.open(`/proto/${encodeURIComponent(fileId)}${frame}`, '_blank', 'noopener');
  };
  return (
    <header className="ed-topbar">
      <div className="ed-topbar-left">
        <Link to="/" className="ed-iconbtn" aria-label="Back to files" title="Back to files">
          <IconBack />
        </Link>
        <MainMenu />
        <FileName />
        {readOnly && <span className="ed-badge">View only</span>}
      </div>
      <Toolbar />
      <div className="ed-topbar-right">
        <PresenceAvatars />
        <span className="ed-save" data-status={shown} role="status" aria-live="polite">
          {STATUS_LABEL[shown]}
        </span>
        <ZoomControl />
        <ShareButton />
        <button className="ed-present" onClick={present} aria-label="Present" title="Present in a new tab">
          <IconPlay size={14} />
          <span>Present</span>
        </button>
      </div>
    </header>
  );
}
