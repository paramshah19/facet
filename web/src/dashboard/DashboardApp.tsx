// Dashboard shell: sidebar + routed main area. Rendered at /* behind auth.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { DashDataProvider } from './data';
import SettingsView from './SettingsView';
import { Sidebar } from './Sidebar';
import { applyStoredTheme } from './theme';
import { ToastProvider } from './toast';
import {
  DraftsView,
  ProjectView,
  RecentView,
  SearchView,
  SharedView,
  ShellContext,
  StarredView,
  TeamView,
  TrashView,
  ViewHeader,
} from './views';
import './dashboard.css';

applyStoredTheme();

const NARROW = '(max-width: 768px)';

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(NARROW).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW);
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

function NotFound() {
  return (
    <>
      <ViewHeader title="Page not found" />
      <div className="dash-content">
        <p className="dash-muted">There’s nothing at this address.</p>
      </div>
    </>
  );
}

const TITLES: [RegExp, string][] = [
  [/^\/$/, 'Recent'],
  [/^\/drafts/, 'Drafts'],
  [/^\/starred/, 'Starred'],
  [/^\/shared/, 'Shared with me'],
  [/^\/trash/, 'Trash'],
  [/^\/search/, 'Search'],
  [/^\/settings/, 'Settings'],
];

function Shell() {
  const narrow = useNarrow();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();
  const sideRef = useRef<HTMLDivElement>(null);
  const lastTrigger = useRef<HTMLElement | null>(null);

  const openDrawer = useCallback(() => {
    lastTrigger.current = document.activeElement as HTMLElement | null;
    setDrawerOpen(true);
  }, []);
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    requestAnimationFrame(() => lastTrigger.current?.focus());
  }, []);
  const shell = useMemo(() => ({ openDrawer }), [openDrawer]);

  // Close the drawer on navigation and when widening past the breakpoint.
  useEffect(() => setDrawerOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!narrow) setDrawerOpen(false);
  }, [narrow]);

  useEffect(() => {
    const match = TITLES.find(([re]) => re.test(location.pathname));
    if (match) document.title = `${match[1]} – Facet`;
    else document.title = 'Facet';
  }, [location.pathname]);

  // Drawer: move focus in, trap Tab, Esc closes.
  useEffect(() => {
    if (!drawerOpen) return;
    const root = sideRef.current;
    root?.querySelector<HTMLElement>('a, button, input')?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('.dash-menu, .dash-dialog')) {
        closeDrawer();
        return;
      }
      if (e.key !== 'Tab' || !root || document.querySelector('.dash-dialog')) return;
      const items = Array.from(root.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input')).filter(
        (el) => el.offsetParent !== null,
      );
      if (!items.length) return;
      if (e.shiftKey && document.activeElement === items[0]) {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (!e.shiftKey && document.activeElement === items[items.length - 1]) {
        e.preventDefault();
        items[0].focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen, closeDrawer]);

  return (
    <ShellContext.Provider value={shell}>
      <div className={`dash${narrow ? ' dash--narrow' : ''}${drawerOpen ? ' dash--drawer-open' : ''}`}>
        <a href="#dash-main" className="dash-skip">
          Skip to content
        </a>
        <div
          ref={sideRef}
          className="dash-sidewrap"
          role={narrow && drawerOpen ? 'dialog' : undefined}
          aria-modal={narrow && drawerOpen ? true : undefined}
          aria-label={narrow && drawerOpen ? 'Navigation' : undefined}
          inert={narrow && !drawerOpen ? true : undefined}
        >
          <Sidebar drawer={narrow} onClose={closeDrawer} />
        </div>
        {narrow && drawerOpen && <div className="dash-scrim" onClick={closeDrawer} aria-hidden="true" />}
        <main id="dash-main" className="dash-main" tabIndex={-1} inert={narrow && drawerOpen ? true : undefined}>
          <Routes>
            <Route index element={<RecentView />} />
            <Route path="drafts" element={<DraftsView />} />
            <Route path="starred" element={<StarredView />} />
            <Route path="shared" element={<SharedView />} />
            <Route path="trash" element={<TrashView />} />
            <Route path="search" element={<SearchView />} />
            <Route path="settings" element={<SettingsView />} />
            <Route path="team/:teamId" element={<TeamView />} />
            <Route path="project/:projectId" element={<ProjectView />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
      </div>
    </ShellContext.Provider>
  );
}

export default function DashboardApp() {
  return (
    <ToastProvider>
      <DashDataProvider>
        <Shell />
      </DashDataProvider>
    </ToastProvider>
  );
}
