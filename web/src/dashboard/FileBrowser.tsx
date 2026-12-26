// File grid/list with context menus, inline rename, move dialog and trash actions.
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { FileMeta, Project } from '@facet/shared';
import { api } from '../app/api';
import { IconMore, IconStar, IconTrash } from '../app/icons';
import { markOpened, useDashData, type FilesState } from './data';
import { ConfirmDialog, Dialog } from './Dialog';
import {
  IconCheck,
  IconCopy,
  IconExternal,
  IconGrid,
  IconList,
  IconLink,
  IconMove,
  IconOpen,
  IconPencil,
  IconRestore,
  IconSort,
  IconKindBoard,
  IconKindDesign,
} from './icons';
import { Menu, type MenuAnchor, type MenuEntry } from './Menu';
import { errorMessage, useToast } from './toast';
import { facetPattern, fileLink, readPref, relativeTime, SORT_LABELS, sortFiles, writePref, type SortKey } from './utils';

// ---------- view preferences ----------

export type ViewMode = 'grid' | 'list';
const VIEW_KEY = 'facet.dash.view';
const SORT_KEY = 'facet.dash.sort';

/** Layout is remembered globally; sort is remembered per view (`scope`), e.g. Recent defaults to last opened. */
export function useViewPrefs(scope: string, defaultSort: SortKey, sorts: SortKey[]) {
  const [view, setViewState] = useState<ViewMode>(() => readPref<ViewMode>(VIEW_KEY, ['grid', 'list'], 'grid'));
  const key = `${SORT_KEY}.${scope}`;
  const [sortState, setSortState] = useState<{ key: string; sort: SortKey }>(() => ({
    key,
    sort: readPref<SortKey>(key, sorts, defaultSort),
  }));
  // Re-read when the scope changes (navigating between views reuses the component).
  const sort = sortState.key === key ? sortState.sort : readPref<SortKey>(key, sorts, defaultSort);
  return {
    view,
    sort,
    sorts,
    setView(v: ViewMode) {
      setViewState(v);
      writePref(VIEW_KEY, v);
    },
    setSort(s: SortKey) {
      setSortState({ key, sort: s });
      writePref(key, s);
    },
  };
}

export function FileToolbar({
  view,
  sort,
  sorts,
  onView,
  onSort,
  count,
}: {
  view: ViewMode;
  sort: SortKey;
  sorts: SortKey[];
  onView(v: ViewMode): void;
  onSort(s: SortKey): void;
  count: number | null;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  return (
    <div className="dash-toolbar">
      <span className="dash-toolbar__count" aria-live="polite">
        {!count ? '' : count === 1 ? '1 file' : `${count} files`}
      </span>
      <div className="dash-toolbar__right">
        <button
          type="button"
          className="dash-btn dash-btn--ghost dash-btn--sm"
          aria-haspopup="menu"
          aria-expanded={!!menu}
          onClick={(e) => setMenu(menu ? null : e.currentTarget)}
        >
          <IconSort size={14} />
          <span>{SORT_LABELS[sort]}</span>
        </button>
        {menu && (
          <Menu
            label="Sort files"
            anchor={menu}
            align="end"
            onClose={() => setMenu(null)}
            items={sorts.map((s) => ({
              label: SORT_LABELS[s],
              icon: s === sort ? <IconCheck size={14} /> : undefined,
              onSelect: () => onSort(s),
            }))}
          />
        )}
        <div className="dash-seg" role="group" aria-label="Layout">
          <button
            type="button"
            className="dash-seg__btn"
            aria-pressed={view === 'grid'}
            aria-label="Grid view"
            title="Grid view"
            onClick={() => onView('grid')}
          >
            <IconGrid size={14} />
          </button>
          <button
            type="button"
            className="dash-seg__btn"
            aria-pressed={view === 'list'}
            aria-label="List view"
            title="List view"
            onClick={() => onView('list')}
          >
            <IconList size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- thumbnail ----------

export const FacetArt = memo(function FacetArt({ seed, className }: { seed: string; className?: string }) {
  const facets = useMemo(() => facetPattern(seed), [seed]);
  return (
    <svg className={className ?? 'dash-art'} viewBox="0 0 240 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {facets.map((f, i) => (
        <polygon key={i} points={f.points} style={{ fillOpacity: 0.06 + f.weight * 0.52 }} />
      ))}
    </svg>
  );
});

function Thumbnail({ file }: { file: FileMeta }) {
  const [failed, setFailed] = useState(false);
  if (file.thumbnailUrl && !failed) {
    const sep = file.thumbnailUrl.includes('?') ? '&' : '?';
    return (
      <img
        className="dash-thumb__img"
        src={`${file.thumbnailUrl}${sep}v=${file.updatedAt}`}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    );
  }
  return <FacetArt seed={file.id} />;
}

// ---------- inline rename ----------

function RenameInput({ initial, onDone }: { initial: string; onDone(name: string | null): void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={ref}
      className="dash-rename"
      aria-label="File name"
      value={value}
      maxLength={200}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(value.trim() && value.trim() !== initial ? value.trim() : null);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={() => finish(value.trim() && value.trim() !== initial ? value.trim() : null)}
    />
  );
}

// ---------- keyboard movement between cards ----------

function moveFocus(from: HTMLElement, key: string, view: ViewMode) {
  const list = from.closest('.dash-files');
  if (!list) return;
  const cards = Array.from(list.querySelectorAll<HTMLElement>('[data-file-card]'));
  const i = cards.indexOf(from);
  if (key === 'Home') return cards[0]?.focus();
  if (key === 'End') return cards[cards.length - 1]?.focus();
  if (view === 'list' || key === 'ArrowLeft' || key === 'ArrowRight') {
    const d = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1;
    return cards[i + d]?.focus();
  }
  // Grid up/down: nearest card in the next/previous row by horizontal center.
  const r = from.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const down = key === 'ArrowDown';
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const c of cards) {
    const cr = c.getBoundingClientRect();
    const dy = down ? cr.top - r.top : r.top - cr.top;
    if (dy < 4) continue;
    const score = dy * 4 + Math.abs(cr.left + cr.width / 2 - cx);
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  best?.focus();
}

// ---------- card / row ----------

interface ItemProps {
  file: FileMeta;
  view: ViewMode;
  trash: boolean;
  selected: boolean;
  renaming: boolean;
  location: string | null;
  now: number;
  onSelect(): void;
  onOpen(): void;
  onMenu(anchor: MenuAnchor): void;
  onRename(name: string | null): void;
  onStartRename(): void;
  onDelete(): void;
  onToggleStar(): void;
}

const FileItem = memo(function FileItem(p: ItemProps) {
  const { file } = p;
  const moreRef = useRef<HTMLButtonElement>(null);
  const timeLabel = p.trash && file.deletedAt ? `Deleted ${relativeTime(file.deletedAt, p.now)}` : `Edited ${relativeTime(file.updatedAt, p.now)}`;

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (p.trash) p.onMenu(moreRef.current!);
      else p.onOpen();
    } else if (e.key === 'F2' && !p.trash && file.role !== 'viewer') {
      e.preventDefault();
      p.onStartRename();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !p.trash && file.role !== 'viewer') {
      e.preventDefault();
      p.onDelete();
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      p.onMenu({ x: r.left + 24, y: r.top + 24 });
    } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      moveFocus(e.currentTarget, e.key, p.view);
    } else if (e.key === ' ') {
      e.preventDefault();
      p.onSelect();
    }
  }

  const name = p.renaming ? (
    <RenameInput initial={file.name} onDone={p.onRename} />
  ) : (
    <span className="dash-file__name" title={file.name}>
      {file.name}
    </span>
  );

  return (
    <li className={`dash-file dash-file--${p.view}${p.selected ? ' is-selected' : ''}`}>
      <div
        data-file-card
        data-file-id={file.id}
        className="dash-file__hit"
        tabIndex={0}
        aria-label={`${file.name}, ${timeLabel.toLowerCase()}${file.starred ? ', starred' : ''}`}
        onClick={p.onSelect}
        onFocus={p.onSelect}
        onDoubleClick={() => !p.trash && p.onOpen()}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          e.preventDefault();
          p.onSelect();
          p.onMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        <div className="dash-thumb">
          <Thumbnail file={file} />
          <span className={`dash-kind dash-kind--${file.kind}`} title={file.kind === 'board' ? 'Board' : 'Design file'}>
            {file.kind === 'board' ? <IconKindBoard size={14} /> : <IconKindDesign size={14} />}
            <span className="dash-sr">{file.kind === 'board' ? 'Board' : 'Design file'}</span>
          </span>
        </div>
        <div className="dash-file__meta">
          {name}
          {p.view === 'grid' ? (
            <span className="dash-file__sub">
              {p.location && <span className="dash-file__loc">{p.location}</span>}
              {p.location && <span aria-hidden="true"> · </span>}
              {timeLabel}
            </span>
          ) : null}
        </div>
        {p.view === 'list' && (
          <>
            <span className="dash-file__col dash-file__col--loc">{p.location ?? '—'}</span>
            <span className="dash-file__col dash-file__col--time">{timeLabel.replace(/^(Edited|Deleted) /, '')}</span>
          </>
        )}
      </div>
      {!p.trash && (
        <button
          type="button"
          className={`dash-iconbtn dash-file__star${file.starred ? ' is-on' : ''}`}
          aria-label={file.starred ? `Unstar ${file.name}` : `Star ${file.name}`}
          aria-pressed={file.starred}
          tabIndex={-1}
          onClick={p.onToggleStar}
        >
          <IconStar filled={file.starred} size={14} />
        </button>
      )}
      <button
        ref={moreRef}
        type="button"
        className="dash-iconbtn dash-file__more"
        aria-label={`Actions for ${file.name}`}
        aria-haspopup="menu"
        onClick={(e) => {
          p.onSelect();
          p.onMenu(e.currentTarget);
        }}
      >
        <IconMore />
      </button>
    </li>
  );
});

function SkeletonGrid({ view }: { view: ViewMode }) {
  return (
    <ul className={`dash-files dash-files--${view}`} aria-hidden="true">
      {Array.from({ length: view === 'grid' ? 8 : 6 }, (_, i) => (
        <li key={i} className={`dash-file dash-file--${view} dash-skel`}>
          <div className="dash-file__hit">
            <div className="dash-thumb dash-skel__block" />
            <div className="dash-file__meta">
              <span className="dash-skel__line" style={{ width: `${50 + ((i * 17) % 35)}%` }} />
              {view === 'grid' && <span className="dash-skel__line dash-skel__line--sm" />}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------- browser ----------

export function FileBrowser({
  state,
  view,
  sort,
  trash = false,
  showLocation = true,
  hideWhen,
  empty,
}: {
  state: FilesState;
  view: ViewMode;
  sort: SortKey;
  trash?: boolean;
  showLocation?: boolean;
  /** Remove a file from this view after a change (e.g. unstarred in Starred, moved out of a project). */
  hideWhen?: (f: FileMeta) => boolean;
  empty: ReactNode;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const data = useDashData();
  const [selected, setSelected] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ file: FileMeta; anchor: MenuAnchor } | null>(null);
  const [moving, setMoving] = useState<FileMeta | null>(null);
  const [confirmPurge, setConfirmPurge] = useState<FileMeta | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const { files, setFiles } = state;

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const sorted = useMemo(() => sortFiles(files, sort), [files, sort]);

  function replace(f: FileMeta) {
    setFiles((list) => (hideWhen?.(f) ? list.filter((x) => x.id !== f.id) : list.map((x) => (x.id === f.id ? f : x))));
  }
  function remove(id: string) {
    setFiles((list) => list.filter((x) => x.id !== id));
  }
  const refreshCounts = () => void data.reload();

  const actions = {
    open: (f: FileMeta) => {
      void markOpened(f.id);
      navigate(fileLink(f.id, f.kind));
    },
    openTab: (f: FileMeta) => {
      void markOpened(f.id);
      window.open(fileLink(f.id, f.kind), '_blank', 'noopener');
    },
    async rename(f: FileMeta, name: string) {
      setFiles((list) => list.map((x) => (x.id === f.id ? { ...x, name } : x)));
      try {
        const { file } = await api.patch<{ file: FileMeta }>(`/files/${f.id}`, { name });
        replace(file);
        toast.show(`Renamed to “${file.name}”`);
      } catch (e) {
        replace(f);
        toast.error(`Could not rename: ${errorMessage(e)}`);
      }
    },
    async duplicate(f: FileMeta) {
      try {
        const { file } = await api.post<{ file: FileMeta }>(`/files/${f.id}/duplicate`);
        setFiles((list) => [file, ...list]);
        setSelected(file.id);
        refreshCounts();
        toast.show(`Duplicated as “${file.name}”`);
      } catch (e) {
        toast.error(`Could not duplicate: ${errorMessage(e)}`);
      }
    },
    async star(f: FileMeta) {
      const starred = !f.starred;
      setFiles((list) => list.map((x) => (x.id === f.id ? { ...x, starred } : x)));
      try {
        const { file } = await api.patch<{ file: FileMeta }>(`/files/${f.id}`, { starred });
        replace(file);
      } catch (e) {
        replace(f);
        toast.error(`Could not ${starred ? 'star' : 'unstar'}: ${errorMessage(e)}`);
      }
    },
    async copyLink(f: FileMeta) {
      const url = `${window.location.origin}${fileLink(f.id, f.kind)}`;
      try {
        await navigator.clipboard.writeText(url);
        toast.show('Link copied');
      } catch {
        toast.error(`Copy failed. The link is ${url}`);
      }
    },
    async trash(f: FileMeta) {
      remove(f.id);
      try {
        await api.delete(`/files/${f.id}`);
        refreshCounts();
        toast.show(`Moved “${f.name}” to trash`, {
          label: 'Undo',
          run: async () => {
            try {
              const { file } = await api.post<{ file: FileMeta }>(`/files/${f.id}/restore`);
              setFiles((list) => (list.some((x) => x.id === file.id) ? list : [file, ...list]));
              refreshCounts();
            } catch (e) {
              toast.error(`Could not restore: ${errorMessage(e)}`);
            }
          },
        });
      } catch (e) {
        setFiles((list) => [f, ...list]);
        toast.error(`Could not delete: ${errorMessage(e)}`);
      }
    },
    async restore(f: FileMeta) {
      try {
        await api.post(`/files/${f.id}/restore`);
        remove(f.id);
        refreshCounts();
        toast.show(`Restored “${f.name}”`);
      } catch (e) {
        toast.error(`Could not restore: ${errorMessage(e)}`);
      }
    },
    async purge(f: FileMeta) {
      try {
        await api.delete(`/files/${f.id}?permanent=1`);
        remove(f.id);
        toast.show(`Deleted “${f.name}” forever`);
      } catch (e) {
        toast.error(`Could not delete: ${errorMessage(e)}`);
        throw e;
      }
    },
  };

  function menuItems(f: FileMeta): MenuEntry[] {
    if (trash) {
      return [
        { label: 'Restore', icon: <IconRestore size={14} />, onSelect: () => void actions.restore(f) },
        'separator',
        {
          label: 'Delete forever',
          icon: <IconTrash size={14} />,
          danger: true,
          disabled: f.role === 'viewer',
          onSelect: () => setConfirmPurge(f),
        },
      ];
    }
    const canEdit = f.role !== 'viewer';
    return [
      { label: 'Open', icon: <IconOpen size={14} />, hint: 'Enter', onSelect: () => actions.open(f) },
      { label: 'Open in new tab', icon: <IconExternal size={14} />, onSelect: () => actions.openTab(f) },
      'separator',
      { label: 'Rename', icon: <IconPencil size={14} />, hint: 'F2', disabled: !canEdit, onSelect: () => setRenaming(f.id) },
      { label: 'Duplicate', icon: <IconCopy size={14} />, disabled: !canEdit, onSelect: () => void actions.duplicate(f) },
      { label: 'Move to project…', icon: <IconMove size={14} />, disabled: !canEdit, onSelect: () => setMoving(f) },
      {
        label: f.starred ? 'Unstar' : 'Star',
        icon: <IconStar size={14} filled={f.starred} />,
        onSelect: () => void actions.star(f),
      },
      { label: 'Copy link', icon: <IconLink size={14} />, onSelect: () => void actions.copyLink(f) },
      'separator',
      {
        label: 'Delete',
        icon: <IconTrash size={14} />,
        hint: 'Del',
        danger: true,
        disabled: !canEdit,
        onSelect: () => void actions.trash(f),
      },
    ];
  }

  if (state.loading && files.length === 0) return <SkeletonGrid view={view} />;
  if (state.error && files.length === 0) {
    return (
      <div className="dash-empty" role="alert">
        <h3 className="dash-empty__title">Files didn’t load</h3>
        <p className="dash-empty__text">{state.error}</p>
        <button type="button" className="dash-btn" onClick={() => void state.reload()}>
          Try again
        </button>
      </div>
    );
  }
  if (sorted.length === 0) return <>{empty}</>;

  return (
    <>
      {view === 'list' && (
        <div className="dash-listhead" aria-hidden="true">
          <span>Name</span>
          <span>Location</span>
          <span>{trash ? 'Deleted' : 'Edited'}</span>
          <span />
        </div>
      )}
      <ul className={`dash-files dash-files--${view}`} aria-label="Files">
        {sorted.map((f) => {
          const project = data.projectById(f.projectId);
          const team = data.teamById(f.teamId);
          const location = showLocation
            ? project
              ? project.isDrafts
                ? 'Drafts'
                : team && !team.personal
                  ? `${team.name} / ${project.name}`
                  : project.name
              : null
            : null;
          return (
            <FileItem
              key={f.id}
              file={f}
              view={view}
              trash={trash}
              now={now}
              selected={selected === f.id}
              renaming={renaming === f.id}
              location={location}
              onSelect={() => setSelected(f.id)}
              onOpen={() => actions.open(f)}
              onMenu={(anchor) => setMenu({ file: f, anchor })}
              onStartRename={() => setRenaming(f.id)}
              onRename={(name) => {
                setRenaming(null);
                if (name) void actions.rename(f, name);
                // Return focus to the card after the input unmounts.
                requestAnimationFrame(() =>
                  document.querySelector<HTMLElement>(`[data-file-id="${CSS.escape(f.id)}"]`)?.focus(),
                );
              }}
              onDelete={() => void actions.trash(f)}
              onToggleStar={() => void actions.star(f)}
            />
          );
        })}
      </ul>
      {menu && (
        <Menu
          label={`Actions for ${menu.file.name}`}
          anchor={menu.anchor}
          align="end"
          items={menuItems(menu.file)}
          onClose={() => setMenu(null)}
        />
      )}
      {moving && (
        <MoveDialog
          file={moving}
          onClose={() => setMoving(null)}
          onMoved={(file, project) => {
            replace(file);
            refreshCounts();
            toast.show(`Moved “${file.name}” to ${project.isDrafts ? 'Drafts' : project.name}`);
          }}
        />
      )}
      {confirmPurge && (
        <ConfirmDialog
          title="Delete forever?"
          message={
            <>
              <strong>{confirmPurge.name}</strong> and its version history will be permanently deleted. This can’t be
              undone.
            </>
          }
          confirmLabel="Delete forever"
          onConfirm={() => actions.purge(confirmPurge)}
          onClose={() => setConfirmPurge(null)}
        />
      )}
    </>
  );
}

// ---------- move dialog ----------

function MoveDialog({
  file,
  onClose,
  onMoved,
}: {
  file: FileMeta;
  onClose(): void;
  onMoved(file: FileMeta, project: Project): void;
}) {
  const { teams, projects } = useDashData();
  const toast = useToast();
  const [target, setTarget] = useState<string>(file.projectId);
  const [busy, setBusy] = useState(false);
  const groups = teams
    .filter((t) => t.role !== 'viewer')
    .map((t) => ({ team: t, projects: projects[t.id] ?? [] }))
    .filter((g) => g.projects.length > 0);

  async function submit() {
    if (target === file.projectId) return onClose();
    const project = groups.flatMap((g) => g.projects).find((p) => p.id === target);
    if (!project) return;
    setBusy(true);
    try {
      const res = await api.patch<{ file: FileMeta }>(`/files/${file.id}`, { projectId: target });
      onMoved(res.file, project);
      onClose();
    } catch (e) {
      toast.error(`Could not move: ${errorMessage(e)}`);
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Move “${file.name}”`}
      onClose={busy ? () => {} : onClose}
      onSubmit={submit}
      footer={
        <>
          <button type="button" className="dash-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="dash-btn dash-btn--primary" disabled={busy || target === file.projectId}>
            {busy ? 'Moving…' : 'Move'}
          </button>
        </>
      }
    >
      <div className="dash-movelist" role="radiogroup" aria-label="Destination project">
        {groups.map((g) => (
          <fieldset key={g.team.id} className="dash-movelist__group">
            <legend className="dash-movelist__team">{g.team.personal ? 'Your space' : g.team.name}</legend>
            {g.projects.map((p) => (
              <label key={p.id} className={`dash-movelist__item${target === p.id ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="move-target"
                  value={p.id}
                  checked={target === p.id}
                  onChange={() => setTarget(p.id)}
                />
                <span className="dash-movelist__name">{p.isDrafts ? 'Drafts' : p.name}</span>
                {p.id === file.projectId && <span className="dash-movelist__current">Current</span>}
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </Dialog>
  );
}
