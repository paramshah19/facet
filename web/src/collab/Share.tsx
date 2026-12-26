// Share button and dialog: invite by email, per-person roles, link access, copy link.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { FileMeta, FileShare, LinkAccess, Role } from '@facet/shared';
import { useAuth } from '../app/auth';
import { ApiRequestError, api } from '../app/api';
import { useEditor } from '../editor/state/store';
import { IconCheckCircle, IconLink } from './icons';
import { Avatar } from './CommentUI';
import { Modal } from './Modal';
import { colorForUser } from './presence';
import { useCollab } from './store';

type ShareRole = Exclude<Role, 'owner'>;

const LINK_LABEL: Record<LinkAccess, string> = {
  none: 'Only people invited',
  view: 'Anyone with the link can view',
  edit: 'Anyone with the link can edit',
};

export function shareUrl(fileId: string, origin = location.origin): string {
  return `${origin}/file/${encodeURIComponent(fileId)}`;
}

/** Human message for a failed share call. */
export function shareErrorMessage(e: unknown): string {
  if (e instanceof ApiRequestError) {
    if (e.code === 'user_not_found') return 'No Facet account uses that email. Ask them to sign up first, then invite them.';
    if (e.code === 'forbidden') return 'You need edit access to change sharing.';
    if (e.code === 'invalid_request') return 'Enter a valid email address.';
    return e.message;
  }
  return 'The server could not be reached. Try again.';
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // clipboard API blocked (insecure origin, permissions): fall back to a selection copy
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

function ShareDialog({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const file = useEditor((s) => s.file);
  const role: Role = useEditor((s) => s.file?.role ?? 'viewer');
  const canManage = role !== 'viewer' && !useEditor.getState().readOnly;
  const [shares, setShares] = useState<FileShare[]>([]);
  const [linkAccess, setLinkAccess] = useState<LinkAccess>(file?.linkAccess ?? 'none');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<ShareRole>('editor');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const base = file ? `/files/${encodeURIComponent(file.id)}` : '';

  const load = useCallback(async () => {
    if (!file) return;
    try {
      const res = await api.get<{ shares: FileShare[]; linkAccess: LinkAccess }>(`${base}/shares`);
      setShares(res.shares);
      setLinkAccess(res.linkAccess);
      setError(null);
    } catch (e) {
      setError(shareErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [file, base]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!file) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(shareErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const invite = (e: FormEvent) => {
    e.preventDefault();
    const addr = email.trim();
    if (!addr) return;
    void run(async () => {
      await api.post(`${base}/shares`, { email: addr, role: inviteRole });
      setEmail('');
    });
  };

  const changeLink = (value: LinkAccess) =>
    run(async () => {
      const res = await api.patch<{ file: FileMeta }>(base, { linkAccess: value });
      useEditor.getState().set({ file: { ...file, ...res.file } });
    });

  const copy = async () => {
    const ok = await copyText(shareUrl(file.id));
    setCopied(ok);
    if (!ok) setError('Could not copy automatically. Select the link and copy it.');
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Modal title={`Share “${file.name}”`} onClose={onClose} width={500} className="collab-share">
      {canManage ? (
        <form className="collab-invite" onSubmit={invite}>
          <input
            data-autofocus
            type="email"
            required
            value={email}
            placeholder="Invite by email"
            aria-label="Email address to invite"
            onChange={(e) => setEmail(e.target.value)}
          />
          <select value={inviteRole} aria-label="Role for the invited person" onChange={(e) => setInviteRole(e.target.value as ShareRole)}>
            <option value="editor">Can edit</option>
            <option value="viewer">Can view</option>
          </select>
          <button className="collab-btn collab-btn-primary" type="submit" disabled={busy || !email.trim()}>
            Invite
          </button>
        </form>
      ) : (
        <p className="collab-note">You have view-only access, so you cannot change who can open this file.</p>
      )}
      {error && (
        <p className="collab-error" role="alert">
          {error}
        </p>
      )}

      <section aria-label="People with access">
        <h3 className="collab-h3">People with access</h3>
        {loading ? (
          <p className="collab-note">Loading…</p>
        ) : shares.length === 0 ? (
          <p className="collab-note">Nobody has been invited to this file yet. People on its team can already open it.</p>
        ) : (
          <ul className="collab-people">
            {shares.map((s) => (
              <li key={s.userId} data-testid="share-row">
                <Avatar name={s.name} color={colorForUser(s.userId)} size={28} />
                <span className="collab-person">
                  <strong>{s.name}</strong>
                  <span className="collab-faint">{s.email}</span>
                </span>
                {canManage ? (
                  <select
                    value={s.role}
                    aria-label={`Role of ${s.name}`}
                    disabled={busy}
                    onChange={(e) => void run(async () => void (await api.post(`${base}/shares`, { email: s.email, role: e.target.value })))}
                  >
                    <option value="editor">Can edit</option>
                    <option value="viewer">Can view</option>
                  </select>
                ) : (
                  <span className="collab-faint">{s.role === 'editor' ? 'Can edit' : 'Can view'}</span>
                )}
                {(canManage || s.userId === user?.id) && (
                  <button
                    className="collab-btn"
                    disabled={busy}
                    aria-label={s.userId === user?.id ? 'Leave this file' : `Remove ${s.name}`}
                    onClick={() => void run(async () => void (await api.delete(`${base}/shares/${encodeURIComponent(s.userId)}`)))}
                  >
                    {s.userId === user?.id ? 'Leave' : 'Remove'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Link access" className="collab-link">
        <h3 className="collab-h3">Link access</h3>
        <div className="collab-link-row">
          <select
            value={linkAccess}
            disabled={!canManage || busy}
            aria-label="Who can open this file with the link"
            onChange={(e) => void changeLink(e.target.value as LinkAccess)}
          >
            {(Object.keys(LINK_LABEL) as LinkAccess[]).map((k) => (
              <option key={k} value={k}>
                {LINK_LABEL[k]}
              </option>
            ))}
          </select>
          <button className="collab-btn" onClick={() => void copy()}>
            {copied ? <IconCheckCircle size={14} /> : <IconLink size={14} />}
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
        <p className="collab-note">
          {linkAccess === 'none'
            ? 'The link only works for people you invited and members of the team.'
            : 'People must be signed in to a Facet account to use the link.'}
        </p>
      </section>
    </Modal>
  );
}

export function ShareButton() {
  const open = useCollab((s) => s.shareOpen);
  const fileId = useEditor((s) => s.fileId);
  if (!fileId) return null;
  return (
    <>
      <button className="collab-share-btn" onClick={() => useCollab.getState().set({ shareOpen: true })} aria-haspopup="dialog">
        Share
      </button>
      {open && <ShareDialog onClose={() => useCollab.getState().set({ shareOpen: false })} />}
    </>
  );
}
