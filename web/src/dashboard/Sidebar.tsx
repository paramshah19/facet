// Left navigation: account menu, search, places, teams → projects.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import type { Team } from '@facet/shared';
import { useAuth } from '../app/auth';
import { FacetLogo, IconChevronDown, IconChevronRight, IconClose, IconPlus, IconSearch, IconStar, IconTrash } from '../app/icons';
import { useDashData } from './data';
import { IconClock, IconDraft, IconFolder, IconLogout, IconMoon, IconSettings, IconShared, IconSun, IconTeam } from './icons';
import { Menu } from './Menu';
import { useTheme } from './theme';
import { errorMessage, useToast } from './toast';
import { readPref, writePref } from './utils';
import { Avatar, NewProjectDialog, NewTeamDialog } from './views';

function Item({ to, icon, children, end }: { to: string; icon: ReactNode; children: ReactNode; end?: boolean }) {
  return (
    <li>
      <NavLink to={to} end={end} className={({ isActive }) => `dash-nav__item${isActive ? ' is-active' : ''}`}>
        <span className="dash-nav__icon">{icon}</span>
        <span className="dash-nav__label">{children}</span>
      </NavLink>
    </li>
  );
}

function SearchBox() {
  const navigate = useNavigate();
  const location = useLocation();
  const onSearch = location.pathname === '/search';
  const urlQ = onSearch ? (new URLSearchParams(location.search).get('q') ?? '') : '';
  const [value, setValue] = useState(urlQ);
  const ref = useRef<HTMLInputElement>(null);
  const typed = useRef(false);

  // Keep the box in sync when the URL changes from elsewhere (back button, leaving search).
  useEffect(() => {
    if (!typed.current) setValue(urlQ);
  }, [urlQ]);

  // Debounced navigation while typing.
  useEffect(() => {
    if (!typed.current) return;
    const t = window.setTimeout(() => {
      typed.current = false;
      const q = value.trim();
      if (q) navigate(`/search?q=${encodeURIComponent(q)}`, { replace: onSearch });
      else if (onSearch) navigate('/search', { replace: true });
    }, 250);
    return () => window.clearTimeout(t);
  }, [value, navigate, onSearch]);

  // "/" or Ctrl/Cmd+K focuses search.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      const typing = t.closest('input, textarea, select, [contenteditable="true"]');
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        ref.current?.focus();
        ref.current?.select();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <form
      role="search"
      className="dash-search"
      onSubmit={(e) => {
        e.preventDefault();
        typed.current = false;
        const q = value.trim();
        if (q) navigate(`/search?q=${encodeURIComponent(q)}`, { replace: onSearch });
      }}
    >
      <IconSearch size={14} className="dash-search__icon" />
      <input
        ref={ref}
        className="dash-search__input"
        type="search"
        placeholder="Search files"
        aria-label="Search files"
        value={value}
        onChange={(e) => {
          typed.current = true;
          setValue(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.stopPropagation();
            typed.current = true;
            setValue('');
          }
        }}
      />
      <kbd className="dash-search__kbd" aria-hidden="true">
        /
      </kbd>
    </form>
  );
}

function TeamGroup({ team, onNewProject }: { team: Team; onNewProject(t: Team): void }) {
  const { projects } = useDashData();
  const key = `facet.dash.team.${team.id}.collapsed`;
  const [open, setOpen] = useState(() => readPref(key, ['1', '0'], '0') === '0');
  const list = (projects[team.id] ?? []).filter((p) => !p.isDrafts);
  const listId = `team-${team.id}-projects`;
  const canEdit = team.role !== 'viewer';
  return (
    <li className="dash-team">
      <div className="dash-team__row">
        <button
          type="button"
          className="dash-team__toggle"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={open ? `Collapse ${team.name}` : `Expand ${team.name}`}
          onClick={() => {
            setOpen(!open);
            writePref(key, open ? '1' : '0');
          }}
        >
          {open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
        </button>
        <NavLink to={`/team/${team.id}`} className={({ isActive }) => `dash-nav__item dash-team__name${isActive ? ' is-active' : ''}`}>
          <span className="dash-nav__icon">
            <IconTeam />
          </span>
          <span className="dash-nav__label">{team.name}</span>
        </NavLink>
      </div>
      {open && (
        <ul id={listId} className="dash-team__projects">
          {list.map((p) => (
            <Item key={p.id} to={`/project/${p.id}`} icon={<IconFolder size={14} />}>
              {p.name}
            </Item>
          ))}
          {canEdit && (
            <li>
              <button type="button" className="dash-nav__item dash-nav__item--add" onClick={() => onNewProject(team)}>
                <span className="dash-nav__icon">
                  <IconPlus size={12} />
                </span>
                <span className="dash-nav__label">New project</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

export function Sidebar({ onClose, drawer }: { onClose(): void; drawer: boolean }) {
  const { user, logout } = useAuth();
  const { teams, loading } = useDashData();
  const navigate = useNavigate();
  const toast = useToast();
  const [theme, setTheme] = useTheme();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'team' } | { kind: 'project'; team: Team } | null>(null);

  return (
    <nav className="dash-side" aria-label="Main">
      <div className="dash-side__top">
        <button
          type="button"
          className="dash-account"
          aria-haspopup="menu"
          aria-expanded={!!menu}
          onClick={(e) => setMenu(menu ? null : e.currentTarget)}
        >
          <span className="dash-account__logo">
            <FacetLogo size={22} />
          </span>
          <span className="dash-account__text">
            <span className="dash-account__brand">Facet</span>
            <span className="dash-account__user">{user?.name}</span>
          </span>
          <IconChevronDown size={12} className="dash-account__chev" />
        </button>
        <button
          type="button"
          className="dash-iconbtn"
          aria-label={theme === 'dark' ? 'Switch to day mode' : 'Switch to night mode'}
          title={theme === 'dark' ? 'Day mode' : 'Night mode'}
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />}
        </button>
        {drawer && (
          <button type="button" className="dash-iconbtn dash-side__close" aria-label="Close navigation" onClick={onClose}>
            <IconClose />
          </button>
        )}
      </div>
      {menu && user && (
        <Menu
          label="Account"
          anchor={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Settings', icon: <IconSettings size={14} />, onSelect: () => navigate('/settings') },
            {
              label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
              icon: theme === 'dark' ? <IconSun size={14} /> : <IconMoon size={14} />,
              onSelect: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
            },
            'separator',
            {
              label: 'Log out',
              icon: <IconLogout size={14} />,
              onSelect: async () => {
                try {
                  await logout();
                  navigate('/login', { replace: true });
                } catch (e) {
                  toast.error(`Could not log out: ${errorMessage(e)}`);
                }
              },
            },
          ]}
        />
      )}

      <SearchBox />

      <div className="dash-side__scroll">
        <ul className="dash-nav">
          <Item to="/" end icon={<IconClock />}>
            Recent
          </Item>
          <Item to="/drafts" icon={<IconDraft />}>
            Drafts
          </Item>
          <Item to="/starred" icon={<IconStar />}>
            Starred
          </Item>
          <Item to="/shared" icon={<IconShared />}>
            Shared with me
          </Item>
          <Item to="/trash" icon={<IconTrash />}>
            Trash
          </Item>
        </ul>

        <div className="dash-side__section">
          <h2 className="dash-side__heading" id="side-teams">
            Teams
          </h2>
        </div>
        {loading ? (
          <ul className="dash-nav" aria-hidden="true">
            {[0, 1].map((i) => (
              <li key={i} className="dash-nav__item dash-skel">
                <span className="dash-skel__line" style={{ width: 100 + i * 30 }} />
              </li>
            ))}
          </ul>
        ) : (
          <ul className="dash-nav" aria-labelledby="side-teams">
            {teams.map((t) => (
              <TeamGroup key={t.id} team={t} onNewProject={(team) => setDialog({ kind: 'project', team })} />
            ))}
            <li>
              <button type="button" className="dash-nav__item dash-nav__item--add" onClick={() => setDialog({ kind: 'team' })}>
                <span className="dash-nav__icon">
                  <IconPlus size={12} />
                </span>
                <span className="dash-nav__label">New team</span>
              </button>
            </li>
          </ul>
        )}
      </div>

      <div className="dash-side__foot">
        {user && <Avatar name={user.name} color={user.avatarColor} size={22} />}
        <span className="dash-side__email" title={user?.email}>
          {user?.email}
        </span>
      </div>

      {dialog?.kind === 'team' && <NewTeamDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'project' && <NewProjectDialog team={dialog.team} onClose={() => setDialog(null)} />}
    </nav>
  );
}
