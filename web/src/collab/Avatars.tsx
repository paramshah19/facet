// Top bar: who else is in this file. Clicking an avatar follows that person.
import { useMemo } from 'react';
import { Avatar } from './CommentUI';
import { useCollab, type Peer } from './store';

const MAX_SHOWN = 4;

export function PresenceAvatars() {
  const peers = useCollab((s) => s.peers);
  const followingId = useCollab((s) => s.followingId);
  // one avatar per person, even with several tabs open
  const people = useMemo(() => {
    const byUser = new Map<string, Peer>();
    for (const p of peers) if (!byUser.has(p.user.id)) byUser.set(p.user.id, p);
    return [...byUser.values()];
  }, [peers]);
  if (!people.length) return null;
  const shown = people.slice(0, MAX_SHOWN);
  const extra = people.length - shown.length;
  return (
    <div className="collab-avatars" role="group" aria-label="People in this file">
      {shown.map((p) => {
        const following = followingId === p.user.id;
        return (
          <button
            key={p.user.id}
            className="collab-avatar-btn"
            data-testid="presence-avatar"
            data-following={following}
            aria-pressed={following}
            aria-label={following ? `Stop following ${p.user.name}` : `Follow ${p.user.name}`}
            title={following ? `Following ${p.user.name}` : `${p.user.name} (click to follow)`}
            style={{ ['--ring' as string]: p.user.color }}
            onClick={() => useCollab.getState().set({ followingId: following ? null : p.user.id })}
          >
            <Avatar name={p.user.name} color={p.user.color} size={24} />
          </button>
        );
      })}
      {extra > 0 && (
        <span className="collab-avatar-more" title={people.slice(MAX_SHOWN).map((p) => p.user.name).join(', ')}>
          +{extra}
        </span>
      )}
    </div>
  );
}
