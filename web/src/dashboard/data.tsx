// Dashboard data: teams + projects (shared by sidebar and views) and a per-view files loader.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FileMeta, FileQuery, Project, Team } from '@facet/shared';
import { api } from '../app/api';

interface DashData {
  teams: Team[];
  /** Projects keyed by team id. */
  projects: Record<string, Project[]>;
  loading: boolean;
  error: string | null;
  personalTeam: Team | null;
  drafts: Project | null;
  projectById(id: string): Project | undefined;
  teamById(id: string): Team | undefined;
  reload(): Promise<void>;
  reloadProjects(teamId: string): Promise<void>;
}

const DataContext = createContext<DashData | null>(null);

export function DashDataProvider({ children }: { children: ReactNode }) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [projects, setProjects] = useState<Record<string, Project[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const { teams } = await api.get<{ teams: Team[] }>('/teams');
      const lists = await Promise.all(
        teams.map((t) =>
          api
            .get<{ projects: Project[] }>(`/teams/${encodeURIComponent(t.id)}/projects`)
            .then((r) => r.projects)
            .catch(() => [] as Project[]),
        ),
      );
      const map: Record<string, Project[]> = {};
      teams.forEach((t, i) => (map[t.id] = lists[i]));
      setTeams(teams);
      setProjects(map);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your teams.');
    } finally {
      setLoading(false);
    }
  }, []);

  const reloadProjects = useCallback(async (teamId: string) => {
    const { projects } = await api.get<{ projects: Project[] }>(`/teams/${encodeURIComponent(teamId)}/projects`);
    setProjects((m) => ({ ...m, [teamId]: projects }));
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const value = useMemo<DashData>(() => {
    const personalTeam = teams.find((t) => t.personal) ?? null;
    const all = Object.values(projects).flat();
    const drafts =
      (personalTeam && projects[personalTeam.id]?.find((p) => p.isDrafts)) || all.find((p) => p.isDrafts) || null;
    return {
      teams,
      projects,
      loading,
      error,
      personalTeam,
      drafts,
      projectById: (id) => all.find((p) => p.id === id),
      teamById: (id) => teams.find((t) => t.id === id),
      reload,
      reloadProjects,
    };
  }, [teams, projects, loading, error, reload, reloadProjects]);

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useDashData(): DashData {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useDashData must be used inside <DashDataProvider>');
  return ctx;
}

/**
 * Records "opened" for Recent (the server stamps it on GET /files/:id). Best effort and idempotent, so it
 * is safe alongside the editor's own load of the same file.
 */
export function markOpened(fileId: string): Promise<void> {
  return api.get(`/files/${encodeURIComponent(fileId)}`).then(
    () => undefined,
    () => undefined,
  );
}

export function fileQueryString(q: FileQuery): string {
  const p = new URLSearchParams();
  if (q.projectId) p.set('projectId', q.projectId);
  if (q.teamId) p.set('teamId', q.teamId);
  if (q.q) p.set('q', q.q);
  if (q.starred) p.set('starred', '1');
  if (q.recent) p.set('recent', '1');
  if (q.trash) p.set('trash', '1');
  if (q.sharedWithMe) p.set('sharedWithMe', '1');
  if (q.sort) p.set('sort', q.sort);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export interface FilesState {
  files: FileMeta[];
  loading: boolean;
  error: string | null;
  reload(): Promise<void>;
  /** Local optimistic edits. */
  setFiles: React.Dispatch<React.SetStateAction<FileMeta[]>>;
}

/** Loads GET /api/files for a query. Pass null to skip (e.g. drafts id not known yet). */
export function useFiles(query: FileQuery | null): FilesState {
  const [files, setFiles] = useState<FileMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const qs = query ? fileQueryString(query) : null;
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (qs === null) return;
    const mine = ++seq.current;
    try {
      const res = await api.get<{ files: FileMeta[] }>(`/files${qs}`);
      if (mine !== seq.current) return;
      setFiles(res.files);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof Error ? e.message : 'Could not load files.');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [qs]);

  useEffect(() => {
    setLoading(true);
    setFiles([]);
    void reload();
  }, [reload]);

  return { files, loading: loading || qs === null, error, reload, setFiles };
}
