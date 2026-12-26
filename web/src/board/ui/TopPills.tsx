// Top-left (logo menu, name, badge, pages) and top-right (presence, panels, Share) pills.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { FileMeta } from '@facet/shared';
import { api } from '../../app/api';
import { FacetLogo } from '../../app/icons';
import { PresenceAvatars, ShareButton } from '../../collab';
import { runCommand } from '../../editor/commands';
import { downloadBlob, exportFileName, exportNodes, type ExportFormat } from '../../editor/export';
import { useEditor } from '../../editor/state/store';
import { useDismiss } from '../../editor/ui/hooks';
import { useTheme } from '../../dashboard/theme';
import { useBoardUi } from './boardUi';
import { IconBack, IconChevronDown, IconMoon, IconPages, IconPanels, IconSun } from './icons';
import { MenuList, Tip } from './primitives';

function MainMenu() {
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState<'export' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const commentsOpen = useBoardUi((s) => s.commentsOpen);
  const close = () => {
    setOpen(false);
    setSub(null);
  };
  useDismiss(open, close, ref);

  const doExport = async (format: ExportFormat) => {
    const st = useEditor.getState();
    if (!st.doc || !st.pageId) return;
    try {
      const blob = await exportNodes(st.doc, st.pageId, [], { format, scale: 2 });
      downloadBlob(blob, exportFileName(st.file?.name ?? 'Board', format));
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Export failed');
    }
  };
  const duplicate = async () => {
    const f = useEditor.getState().file;
    if (!f) return;
    try {
      const { file } = await api.post<{ file: FileMeta }>(`/files/${encodeURIComponent(f.id)}/duplicate`);
      navigate(`/board/${encodeURIComponent(file.id)}`);
    } catch {
      window.alert('Could not duplicate this board.');
    }
  };

  return (
    <div className="jam-mainmenu" ref={ref}>
      <Tip label="Main menu" side="bottom">
        <button type="button" className="jam-logo" aria-label="Main menu" aria-haspopup="menu" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
          <FacetLogo size={20} />
          <IconChevronDown size={10} />
        </button>
      </Tip>
      {open && (
        <div className="jam-pop jam-pop--bottom jam-pop--start jam-mainpop" role="menu" aria-label="Main menu">
          <Link to="/" className="jam-li" role="menuitem" onClick={close}>
            <span className="jam-li-check" />
            <span className="jam-li-icon">
              <IconBack size={16} />
            </span>
            <span className="jam-li-label">Back to files</span>
          </Link>
          <MenuList
            onDone={close}
            items={[
              'sep',
              {
                label: 'Rename',
                onSelect: () => {
                  const el = document.querySelector<HTMLInputElement>('.jam-filename');
                  el?.focus();
                  el?.select();
                },
              },
              { label: 'Duplicate', onSelect: () => void duplicate() },
            ]}
          />
          <button type="button" className="jam-li" role="menuitem" aria-haspopup="menu" aria-expanded={sub === 'export'} onClick={() => setSub(sub === 'export' ? null : 'export')}>
            <span className="jam-li-check" />
            <span className="jam-li-label">Export as</span>
            <span className="jam-li-kbd">›</span>
          </button>
          {sub === 'export' && (
            <div className="jam-subexport" role="menu" aria-label="Export as">
              {(['png', 'svg', 'pdf'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  role="menuitem"
                  className="jam-li"
                  onClick={() => {
                    close();
                    void doExport(f);
                  }}
                >
                  <span className="jam-li-check" />
                  <span className="jam-li-label">Export as {f.toUpperCase()}</span>
                </button>
              ))}
            </div>
          )}
          <MenuList
            onDone={close}
            items={[
              'sep',
              { label: 'Version history', kbd: 'Ctrl+Alt+H', onSelect: () => void runCommand('file.history') },
              { label: commentsOpen ? 'Hide comments' : 'Show comments', onSelect: () => useBoardUi.getState().set({ commentsOpen: !commentsOpen }) },
              { label: 'Keyboard shortcuts', kbd: 'Ctrl+/', onSelect: () => useBoardUi.getState().set({ shortcutsOpen: true }) },
            ]}
          />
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
      className="jam-filename"
      aria-label="File name"
      aria-invalid={error}
      value={value}
      readOnly={readOnly}
      spellCheck={false}
      size={Math.max(4, Math.min(32, value.length))}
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

export function TopLeftPill() {
  const saveStatus = useEditor((s) => s.saveStatus);
  return (
    <header className="jam-pill jam-topleft">
      <MainMenu />
      <FileName />
      <span className="jam-badge" title="File type">
        Board
      </span>
      <span className="jam-save sr-only" role="status" aria-live="polite">
        {saveStatus === 'saved' ? 'Saved' : saveStatus === 'saving' ? 'Saving…' : saveStatus === 'offline' ? 'Offline, will retry' : saveStatus === 'error' ? 'Save failed' : ''}
      </span>
      <span className="jam-vdiv" />
      <Tip label="Pages" side="bottom">
        <button type="button" className="jam-iconbtn" aria-label="Pages">
          <IconPages size={24} />
        </button>
      </Tip>
    </header>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const label = theme === 'dark' ? 'Switch to day mode' : 'Switch to night mode';
  return (
    <Tip label={label} side="bottom">
      <button type="button" className="jam-iconbtn" aria-label={label} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
        {theme === 'dark' ? <IconSun size={24} /> : <IconMoon size={24} />}
      </button>
    </Tip>
  );
}

export function TopRightPill() {
  const commentsOpen = useBoardUi((s) => s.commentsOpen);
  return (
    <div className="jam-pill jam-topright">
      <PresenceAvatars />
      <ThemeToggle />
      <Tip label={commentsOpen ? 'Hide comments panel' : 'Show comments panel'} side="bottom">
        <button type="button" className="jam-iconbtn" aria-label="Comments panel" aria-pressed={commentsOpen} onClick={() => useBoardUi.getState().set({ commentsOpen: !commentsOpen })}>
          <IconPanels size={24} />
        </button>
      </Tip>
      <ShareButton />
    </div>
  );
}
