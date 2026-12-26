// Route views inside the dashboard shell.
import { createContext, useContext, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { FileMeta, FileQuery, Project, Role, Team, TeamMember } from '@facet/shared';
import { api, ApiRequestError } from '../app/api';
import { useAuth } from '../app/auth';
import { badgeColors } from '../app/contrast';
import { IconMore, IconPlus, IconSearch, IconStar, IconTrash } from '../app/icons';
import { markOpened, useDashData, useFiles } from './data';
import { ConfirmDialog, PromptDialog } from './Dialog';
import { FacetArt, FileBrowser, FileToolbar, useViewPrefs } from './FileBrowser';
import { IconClock, IconDraft, IconFolder, IconMenu, IconPencil, IconShared, IconUserPlus } from './icons';
import { Menu } from './Menu';
import { errorMessage, useToast } from './toast';
import { fileLink, initials, relativeTime, type SortKey } from './utils';

// ---------- shell context (drawer toggle for narrow screens) ----------

export const ShellContext = createContext<{ openDrawer(): void }>({ openDrawer() {} });

export function ViewHeader({ title, eyebrow, actions }: { title: ReactNode; eyebrow?: ReactNode; actions?: ReactNode }) {
  const { openDrawer } = useContext(ShellContext);
  return (
    <header className="dash-header">
      <button type="button" className="dash-iconbtn dash-header__menu" aria-label="Open navigation" onClick={openDrawer}>
        <IconMenu />
      </button>
      <div className="dash-header__titles">
        {eyebrow && <div className="dash-header__eyebrow">{eyebrow}</div>}
        <h1 className="dash-header__title">{title}</h1>
      </div>
      {actions && <div className="dash-header__actions">{actions}</div>}
    </header>
  );
}

export function Avatar({ name, color, size = 28 }: { name: string; color: string; size?: number }) {
  return (
    <span className="dash-avatar" style={{ ...badgeColors(color), width: size, height: size, fontSize: size * 0.4 }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

// ---------- new file ----------

export function useCreateFile() {
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    async create(projectId: string | undefined) {
      if (!projectId || busy) return;
      setBusy(true);
      try {
        const { file } = await api.post<{ file: FileMeta }>('/files', { projectId, kind: 'board' });
        void markOpened(file.id);
        navigate(fileLink(file.id, 'board'));
      } catch (e) {
        toast.error(`Could not create a file: ${errorMessage(e)}`);
        setBusy(false);
      }
    },
  };
}

function NewFileButton({ projectId }: { projectId: string | undefined }) {
  const { create, busy } = useCreateFile();
  return (
    <button type="button" className="dash-btn dash-btn--primary" disabled={!projectId || busy} onClick={() => void create(projectId)}>
      <IconPlus size={14} />
      <span>{busy ? 'Creating…' : 'New board'}</span>
    </button>
  );
}

/** Empty-state action. */
function NewButtons({ projectId }: { projectId: string | undefined }) {
  const { create, busy } = useCreateFile();
  return (
    <div className="dash-empty__actions">
      <button type="button" className="dash-btn dash-btn--primary" disabled={!projectId || busy} onClick={() => void create(projectId)}>
        <IconPlus size={14} />
        <span>New board</span>
      </button>
    </div>
  );
}

function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text: ReactNode; action?: ReactNode }) {
  return (
    <div className="dash-empty">
      <div className="dash-empty__mark" aria-hidden="true">
        <FacetArt seed={title} className="dash-empty__art" />
        <span className="dash-empty__icon">{icon}</span>
      </div>
      <h2 className="dash-empty__title">{title}</h2>
      <p className="dash-empty__text">{text}</p>
      {action}
    </div>
  );
}

// ---------- generic files view ----------

const ALL_SORTS: SortKey[] = ['updated', 'name', 'created'];

function FilesView({
  scope,
  title,
  eyebrow,
  query,
  newIn,
  trash,
  defaultSort = 'updated',
  sorts = ALL_SORTS,
  hideWhen,
  empty,
  headerExtra,
  showLocation = true,
}: {
  scope: string;
  title: ReactNode;
  eyebrow?: ReactNode;
  query: FileQuery | null;
  newIn?: string | null;
  trash?: boolean;
  defaultSort?: SortKey;
  sorts?: SortKey[];
  hideWhen?: (f: FileMeta) => boolean;
  empty: ReactNode;
  headerExtra?: ReactNode;
  showLocation?: boolean;
}) {
  const state = useFiles(query);
  const prefs = useViewPrefs(scope, defaultSort, sorts);
  return (
    <>
      <ViewHeader
        title={title}
        eyebrow={eyebrow}
        actions={
          <>
            {headerExtra}
            {newIn !== undefined && <NewFileButton projectId={newIn ?? undefined} />}
          </>
        }
      />
      <div className="dash-content">
        <FileToolbar
          view={prefs.view}
          sort={prefs.sort}
          sorts={sorts}
          onView={prefs.setView}
          onSort={prefs.setSort}
          count={state.loading ? null : state.files.length}
        />
        <FileBrowser
          state={state}
          view={prefs.view}
          sort={prefs.sort}
          trash={trash}
          hideWhen={hideWhen}
          showLocation={showLocation}
          empty={empty}
        />
      </div>
    </>
  );
}

export function RecentView() {
  const { drafts } = useDashData();
  return (
    <FilesView
      scope="recent"
      title="Recent"
      query={{ recent: true }}
      newIn={drafts?.id ?? null}
      defaultSort="opened"
      sorts={['opened', 'updated', 'name', 'created']}
      empty={
        <Empty
          icon={<IconClock />}
          title="Nothing opened yet"
          text="Files you open appear here, newest first. Start with a blank canvas."
          action={
            <NewButtons projectId={drafts?.id} />
          }
        />
      }
    />
  );
}

export function DraftsView() {
  const { drafts, loading } = useDashData();
  const id = drafts?.id;
  return (
    <FilesView
      scope="drafts"
      title="Drafts"
      query={id ? { projectId: id } : loading ? null : { projectId: '__none__' }}
      newIn={id ?? null}
      showLocation={false}
      hideWhen={(f) => f.projectId !== id || f.deletedAt !== null}
      empty={
        <Empty
          icon={<IconDraft />}
          title="No drafts"
          text="Drafts are private to you until you move them into a team project."
          action={
            <NewButtons projectId={id} />
          }
        />
      }
    />
  );
}

export function StarredView() {
  return (
    <FilesView
      scope="starred"
      title="Starred"
      query={{ starred: true }}
      hideWhen={(f) => !f.starred}
      empty={<Empty icon={<IconStar />} title="No starred files" text="Star a file from its ⋯ menu to keep it one click away." />}
    />
  );
}

export function SharedView() {
  return (
    <FilesView
      scope="shared"
      title="Shared with me"
      query={{ sharedWithMe: true }}
      empty={
        <Empty
          icon={<IconShared />}
          title="Nothing shared with you yet"
          text="When someone invites you to a file, it shows up here."
        />
      }
    />
  );
}

export function TrashView() {
  return (
    <FilesView
      scope="trash"
      title="Trash"
      query={{ trash: true }}
      trash
      empty={<Empty icon={<IconTrash />} title="Trash is empty" text="Deleted files wait here until you restore them or delete them forever." />}
    />
  );
}

export function SearchView() {
  const [params] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  if (!q) {
    return (
      <>
        <ViewHeader title="Search" />
        <div className="dash-content">
          <Empty icon={<IconSearch />} title="Search your files" text="Type a file name in the search box. Results include drafts, teams and files shared with you." />
        </div>
      </>
    );
  }
  return (
    <FilesView
      scope="search"
      eyebrow="Search results"
      title={<>“{q}”</>}
      query={{ q }}
      empty={<Empty icon={<IconSearch />} title="No matches" text={<>No file names contain “{q}”. Check the spelling or try a shorter word.</>} />}
    />
  );
}

// ---------- project ----------

export function ProjectView() {
  const { projectId = '' } = useParams();
  const data = useDashData();
  const navigate = useNavigate();
  const toast = useToast();
  const project = data.projectById(projectId);
  const team = project ? data.teamById(project.teamId) : undefined;
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);

  if (!project) {
    if (data.loading) return <ViewHeader title="" />;
    return (
      <>
        <ViewHeader title="Project not found" />
        <div className="dash-content">
          <Empty icon={<IconFolder />} title="This project doesn’t exist" text="It may have been deleted, or you don’t have access." action={<Link className="dash-btn" to="/">Back to Recent</Link>} />
        </div>
      </>
    );
  }
  if (project.isDrafts) {
    return <DraftsView />;
  }
  const canEdit = team?.role !== 'viewer';

  return (
    <>
      <FilesView
        scope="project"
        eyebrow={team ? <Link to={`/team/${team.id}`}>{team.name}</Link> : undefined}
        title={project.name}
        query={{ projectId: project.id }}
        newIn={canEdit ? project.id : undefined}
        showLocation={false}
        hideWhen={(f) => f.projectId !== project.id}
        headerExtra={
          canEdit && (
            <button
              type="button"
              className="dash-iconbtn dash-iconbtn--bordered"
              aria-label="Project options"
              aria-haspopup="menu"
              onClick={(e) => setMenu(e.currentTarget)}
            >
              <IconMore />
            </button>
          )
        }
        empty={
          <Empty
            icon={<IconFolder />}
            title="This project is empty"
            text={canEdit ? 'Create a file here, or move one in from Drafts.' : 'No files have been added yet.'}
            action={
              canEdit && (
                <NewButtons projectId={project.id} />
              )
            }
          />
        }
      />
      {menu && (
        <Menu
          label="Project options"
          anchor={menu}
          align="end"
          onClose={() => setMenu(null)}
          items={[
            { label: 'Rename project', icon: <IconPencil size={14} />, onSelect: () => setDialog('rename') },
            'separator',
            { label: 'Delete project', icon: <IconTrash size={14} />, danger: true, onSelect: () => setDialog('delete') },
          ]}
        />
      )}
      {dialog === 'rename' && (
        <PromptDialog
          title="Rename project"
          label="Project name"
          initial={project.name}
          submitLabel="Rename"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await api.patch(`/projects/${project.id}`, { name });
            await data.reloadProjects(project.teamId);
            toast.show(`Renamed to “${name}”`);
          }}
        />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          title="Delete project?"
          message={
            <>
              <strong>{project.name}</strong> will be deleted.{' '}
              {project.fileCount > 0
                ? `Its ${project.fileCount === 1 ? 'file moves' : `${project.fileCount} files move`} to trash, where you can restore ${project.fileCount === 1 ? 'it' : 'them'}.`
                : 'It has no files.'}
            </>
          }
          confirmLabel="Delete project"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            try {
              await api.delete(`/projects/${project.id}`);
              navigate(team ? `/team/${team.id}` : '/');
              await data.reloadProjects(project.teamId);
              toast.show(`Deleted “${project.name}”`);
            } catch (e) {
              toast.error(`Could not delete project: ${errorMessage(e)}`);
              throw e;
            }
          }}
        />
      )}
    </>
  );
}

// ---------- team ----------

export function NewProjectDialog({ team, onClose }: { team: Team; onClose(): void }) {
  const data = useDashData();
  const navigate = useNavigate();
  const toast = useToast();
  return (
    <PromptDialog
      title={`New project in ${team.name}`}
      label="Project name"
      placeholder="e.g. Marketing site"
      submitLabel="Create project"
      onClose={onClose}
      onSubmit={async (name) => {
        const { project } = await api.post<{ project: Project }>('/projects', { teamId: team.id, name });
        await data.reloadProjects(team.id);
        navigate(`/project/${project.id}`);
        toast.show(`Created “${project.name}”`);
      }}
    />
  );
}

export function NewTeamDialog({ onClose }: { onClose(): void }) {
  const data = useDashData();
  const navigate = useNavigate();
  const toast = useToast();
  return (
    <PromptDialog
      title="Create a team"
      label="Team name"
      placeholder="e.g. Acme Design"
      submitLabel="Create team"
      onClose={onClose}
      onSubmit={async (name) => {
        const { team } = await api.post<{ team: Team }>('/teams', { name });
        await data.reload();
        navigate(`/team/${team.id}`);
        toast.show(`Created team “${team.name}”`);
      }}
    />
  );
}

function ProjectCard({ project, now }: { project: Project; now: number }) {
  return (
    <li className="dash-project">
      <Link to={`/project/${project.id}`} className="dash-project__link">
        <span className="dash-project__art">
          <FacetArt seed={project.id} />
          <span className="dash-project__icon" aria-hidden="true">
            <IconFolder size={18} />
          </span>
        </span>
        <span className="dash-project__name">{project.isDrafts ? 'Drafts' : project.name}</span>
        <span className="dash-project__sub">
          {project.fileCount === 1 ? '1 file' : `${project.fileCount} files`} · Updated {relativeTime(project.updatedAt, now)}
        </span>
      </Link>
    </li>
  );
}

export function TeamView() {
  const { teamId = '' } = useParams();
  const data = useDashData();
  const navigate = useNavigate();
  const toast = useToast();
  const team = data.teamById(teamId);
  const projects = data.projects[teamId] ?? [];
  const [dialog, setDialog] = useState<'project' | 'rename' | 'delete' | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const now = Date.now();

  if (!team) {
    if (data.loading) return <ViewHeader title="" />;
    return (
      <>
        <ViewHeader title="Team not found" />
        <div className="dash-content">
          <Empty icon={<IconFolder />} title="This team doesn’t exist" text="It may have been deleted, or you were removed from it." action={<Link className="dash-btn" to="/">Back to Recent</Link>} />
        </div>
      </>
    );
  }
  const canEdit = team.role !== 'viewer';
  const isOwner = team.role === 'owner';

  return (
    <>
      <ViewHeader
        eyebrow={team.personal ? 'Personal space' : `Team · you’re ${roleLabel(team.role).toLowerCase()}`}
        title={team.name}
        actions={
          <>
            {canEdit && (
              <button
                type="button"
                className="dash-iconbtn dash-iconbtn--bordered"
                aria-label="Team options"
                aria-haspopup="menu"
                onClick={(e) => setMenu(e.currentTarget)}
              >
                <IconMore />
              </button>
            )}
            {canEdit && (
              <button type="button" className="dash-btn dash-btn--primary" onClick={() => setDialog('project')}>
                <IconPlus size={14} />
                <span>New project</span>
              </button>
            )}
          </>
        }
      />
      <div className="dash-content">
        <section aria-labelledby="team-projects" className="dash-section">
          <h2 id="team-projects" className="dash-section__title">
            Projects <span className="dash-section__count">{projects.length}</span>
          </h2>
          {projects.length === 0 ? (
            <Empty
              icon={<IconFolder />}
              title="No projects yet"
              text="Projects group related files, like one per product or client."
              action={
                canEdit && (
                  <button type="button" className="dash-btn dash-btn--primary" onClick={() => setDialog('project')}>
                    <IconPlus size={14} />
                    <span>New project</span>
                  </button>
                )
              }
            />
          ) : (
            <ul className="dash-projects">
              {projects.map((p) => (
                <ProjectCard key={p.id} project={p} now={now} />
              ))}
            </ul>
          )}
        </section>
        {!team.personal && <MembersSection team={team} />}
      </div>
      {menu && (
        <Menu
          label="Team options"
          anchor={menu}
          align="end"
          onClose={() => setMenu(null)}
          items={[
            { label: 'Rename team', icon: <IconPencil size={14} />, onSelect: () => setDialog('rename') },
            ...(isOwner && !team.personal
              ? (['separator', { label: 'Delete team', icon: <IconTrash size={14} />, danger: true, onSelect: () => setDialog('delete') }] as const)
              : []),
          ]}
        />
      )}
      {dialog === 'project' && <NewProjectDialog team={team} onClose={() => setDialog(null)} />}
      {dialog === 'rename' && (
        <PromptDialog
          title="Rename team"
          label="Team name"
          initial={team.name}
          submitLabel="Rename"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await api.patch(`/teams/${team.id}`, { name });
            await data.reload();
            toast.show(`Renamed to “${name}”`);
          }}
        />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          title="Delete team?"
          message={
            <>
              <strong>{team.name}</strong>, its projects and files will be deleted for every member. This can’t be undone.
            </>
          }
          confirmLabel="Delete team"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            try {
              await api.delete(`/teams/${team.id}`);
              navigate('/');
              await data.reload();
              toast.show(`Deleted team “${team.name}”`);
            } catch (e) {
              toast.error(`Could not delete team: ${errorMessage(e)}`);
              throw e;
            }
          }}
        />
      )}
    </>
  );
}

function roleLabel(role: Role): string {
  return role === 'owner' ? 'Owner' : role === 'editor' ? 'Editor' : 'Viewer';
}

function MembersSection({ team }: { team: Team }) {
  const { user } = useAuth();
  const data = useDashData();
  const navigate = useNavigate();
  const toast = useToast();
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const isOwner = team.role === 'owner';
  const emailId = useId();
  const roleId = useId();
  const errId = useId();

  async function load() {
    try {
      const res = await api.get<{ members: TeamMember[] }>(`/teams/${team.id}/members`);
      setMembers(res.members);
      setLoadError(null);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }
  useEffect(() => {
    setMembers(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team.id]);

  async function add(e: FormEvent) {
    e.preventDefault();
    const v = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
      setAddError('Enter a valid email address.');
      return;
    }
    if (members?.some((m) => m.email.toLowerCase() === v.toLowerCase())) {
      setAddError('That person is already a member.');
      return;
    }
    setAdding(true);
    setAddError(null);
    try {
      const { member } = await api.post<{ member: TeamMember }>(`/teams/${team.id}/members`, { email: v, role });
      setMembers((m) => [...(m ?? []), member]);
      setEmail('');
      toast.show(`Added ${member.name} as ${roleLabel(member.role).toLowerCase()}`);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'user_not_found') {
        setAddError('No Facet account uses that email. Ask them to sign up first, then add them.');
      } else setAddError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  }

  async function changeRole(m: TeamMember, next: 'editor' | 'viewer') {
    const prev = m.role;
    setMembers((list) => list?.map((x) => (x.userId === m.userId ? { ...x, role: next } : x)) ?? null);
    try {
      await api.patch(`/teams/${team.id}/members/${m.userId}`, { role: next });
      toast.show(`${m.name} is now ${roleLabel(next).toLowerCase()}`);
    } catch (e) {
      setMembers((list) => list?.map((x) => (x.userId === m.userId ? { ...x, role: prev } : x)) ?? null);
      toast.error(`Could not change role: ${errorMessage(e)}`);
    }
  }

  return (
    <section aria-labelledby="team-members" className="dash-section">
      <h2 id="team-members" className="dash-section__title">
        Members {members && <span className="dash-section__count">{members.length}</span>}
      </h2>
      {isOwner && (
        <form className="dash-invite" onSubmit={add} noValidate>
          <label htmlFor={emailId} className="dash-sr">
            Email address
          </label>
          <input
            id={emailId}
            className="dash-input dash-invite__email"
            type="email"
            placeholder="Add people by email"
            autoComplete="off"
            value={email}
            aria-invalid={addError ? true : undefined}
            aria-describedby={addError ? errId : undefined}
            onChange={(e) => {
              setEmail(e.target.value);
              setAddError(null);
            }}
          />
          <label htmlFor={roleId} className="dash-sr">
            Role
          </label>
          <select id={roleId} className="dash-select" value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'viewer')}>
            <option value="editor">Can edit</option>
            <option value="viewer">Can view</option>
          </select>
          <button type="submit" className="dash-btn dash-btn--primary" disabled={adding}>
            <IconUserPlus size={14} />
            <span>{adding ? 'Adding…' : 'Add'}</span>
          </button>
          {addError && (
            <p id={errId} className="dash-field__error dash-invite__error" role="alert">
              {addError}
            </p>
          )}
        </form>
      )}
      {loadError && (
        <p className="dash-field__error" role="alert">
          Members didn’t load: {loadError}{' '}
          <button type="button" className="dash-linkbtn" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!members && !loadError && (
        <ul className="dash-members" aria-hidden="true">
          {[0, 1].map((i) => (
            <li key={i} className="dash-member dash-skel">
              <span className="dash-skel__circle" />
              <span className="dash-skel__line" style={{ width: 160 }} />
            </li>
          ))}
        </ul>
      )}
      {members && (
        <ul className="dash-members">
          {members.map((m) => {
            const self = m.userId === user?.id;
            return (
              <li key={m.userId} className="dash-member">
                <Avatar name={m.name} color={m.avatarColor} size={32} />
                <span className="dash-member__who">
                  <span className="dash-member__name">
                    {m.name}
                    {self && <span className="dash-member__you"> (you)</span>}
                  </span>
                  <span className="dash-member__email">{m.email}</span>
                </span>
                {isOwner && m.role !== 'owner' ? (
                  <select
                    className="dash-select dash-select--sm"
                    aria-label={`Role for ${m.name}`}
                    value={m.role}
                    onChange={(e) => void changeRole(m, e.target.value as 'editor' | 'viewer')}
                  >
                    <option value="editor">Can edit</option>
                    <option value="viewer">Can view</option>
                  </select>
                ) : (
                  <span className="dash-member__role">{m.role === 'owner' ? 'Owner' : m.role === 'editor' ? 'Can edit' : 'Can view'}</span>
                )}
                {m.role !== 'owner' && (isOwner || self) ? (
                  <button type="button" className="dash-btn dash-btn--ghost dash-btn--sm" onClick={() => setRemoving(m)}>
                    {self ? 'Leave' : 'Remove'}
                  </button>
                ) : (
                  <span className="dash-member__spacer" />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {removing && (
        <ConfirmDialog
          title={removing.userId === user?.id ? 'Leave team?' : 'Remove member?'}
          message={
            removing.userId === user?.id ? (
              <>You’ll lose access to <strong>{team.name}</strong> and its files unless they’re shared with you directly.</>
            ) : (
              <>
                <strong>{removing.name}</strong> will lose access to {team.name} and its projects.
              </>
            )
          }
          confirmLabel={removing.userId === user?.id ? 'Leave team' : 'Remove'}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            const m = removing;
            try {
              await api.delete(`/teams/${team.id}/members/${m.userId}`);
              if (m.userId === user?.id) {
                navigate('/');
                await data.reload();
                toast.show(`You left ${team.name}`);
              } else {
                setMembers((list) => list?.filter((x) => x.userId !== m.userId) ?? null);
                toast.show(`Removed ${m.name}`);
              }
            } catch (e) {
              toast.error(`Could not remove: ${errorMessage(e)}`);
              throw e;
            }
          }}
        />
      )}
    </section>
  );
}
