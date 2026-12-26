// Collaboration entry point. The editor imports only these names (docs/ARCHITECTURE.md, integration slots).
import { useEffect, useState } from 'react';
import type { FacetDoc } from '@facet/shared';
import { useAuth } from '../app/auth';
import { registerCommands } from '../editor/commands';
import { useEditor, type SaveStatus } from '../editor/state/store';
import { PresenceAvatars } from './Avatars';
import { CommentsPanelView } from './CommentUI';
import { VersionHistory } from './History';
import { startFollowing, startPresencePublisher, readPeers } from './presence';
import { SyncProvider, type ProviderStatus } from './provider';
import { ShareButton as ShareButtonImpl } from './Share';
import { setProvider } from './session';
import { resetCollab, useCollab } from './store';
import './collab.css';

export { CanvasOverlays } from './Overlays';
export { PresenceAvatars };

/** Save indicator for the top bar, from sync state: dirty edits are "saving" until the server acks them. */
export function saveStatusOf(s: ProviderStatus): SaveStatus {
  if (s.fatal !== null) return 'error';
  if (!s.connected) return 'offline';
  return s.dirty || !s.synced ? 'saving' : 'saved';
}

/** Commands owned by this workstream; registered while an editor is mounted. */
function registerCollabCommands(): () => void {
  return registerCommands([
    {
      id: 'comment.tool',
      label: 'Comment',
      group: 'edit',
      shortcut: 'C',
      run: () => {
        const ed = useEditor.getState();
        ed.setTool(ed.tool === 'comment' ? 'move' : 'comment');
      },
    },
    {
      id: 'file.history',
      label: 'Version history…',
      group: 'file',
      shortcut: 'Mod+Alt+H',
      run: () => useCollab.getState().set({ historyOpen: true }),
    },
    {
      id: 'file.share',
      label: 'Share…',
      group: 'file',
      run: () => useCollab.getState().set({ shareOpen: true }),
    },
  ]);
}

/**
 * Connects a loaded document to realtime sync for `fileId`. Returns null only when WebSocket is not
 * available (the editor then falls back to HTTP autosave). Local edits made while disconnected sync on
 * reconnect, and are pushed over HTTP in the meantime so closing the tab does not lose them.
 */
export function useCollaboration(
  doc: FacetDoc | null,
  fileId: string | null,
): { connected: boolean; synced: boolean } | null {
  const { user } = useAuth();
  const supported = typeof WebSocket !== 'undefined';
  const [state, setState] = useState({ connected: false, synced: false });

  useEffect(() => registerCollabCommands(), []);

  const userId = user?.id ?? null;
  const userName = user?.name ?? '';
  useEffect(() => {
    if (!supported || !doc || !fileId || !userId) return;
    resetCollab();
    const provider = new SyncProvider(doc.ydoc, fileId);
    const stopPresence = startPresencePublisher(provider.awareness, { id: userId, name: userName });
    const stopFollow = startFollowing();
    useCollab.getState().set({ selfClientId: doc.ydoc.clientID });

    // awareness → peers store, at most once per frame
    let raf = 0;
    const flushPeers = () => {
      raf = 0;
      useCollab.getState().set({ peers: readPeers(provider.awareness) });
    };
    const onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
      const self = doc.ydoc.clientID;
      if ([...added, ...updated, ...removed].every((id) => id === self)) return;
      if (!raf) raf = requestAnimationFrame(flushPeers);
    };
    provider.awareness.on('change', onAwareness);

    const onStatus = (s: ProviderStatus) => {
      setState((old) => (old.connected === s.connected && old.synced === s.synced ? old : { connected: s.connected, synced: s.synced }));
      useCollab.getState().set({ connected: s.connected, synced: s.synced, role: s.role, fatal: s.fatal });
      const ed = useEditor.getState();
      ed.setSaveStatus(saveStatusOf(s));
      if (s.role && ed.readOnly !== (s.role === 'viewer')) ed.set({ readOnly: s.role === 'viewer' });
      if (!s.connected && raf === 0) raf = requestAnimationFrame(flushPeers);
    };
    const off = provider.onStatus(onStatus);
    onStatus(provider.status);
    provider.connect();
    setProvider(provider);
    if (import.meta.env.DEV) (window as unknown as { __facetSync?: SyncProvider }).__facetSync = provider; // dev-only debugging / e2e hook

    return () => {
      if (raf) cancelAnimationFrame(raf);
      off();
      stopFollow();
      stopPresence();
      provider.awareness.off('change', onAwareness);
      provider.destroy();
      setProvider(null);
      resetCollab();
      setState({ connected: false, synced: false });
    };
  }, [supported, doc, fileId, userId, userName]);

  return supported ? state : null;
}

/** Share button + dialog (and the version history dialog), shown in the top bar. */
export function ShareButton() {
  return (
    <>
      <ShareButtonImpl />
      <VersionHistory />
    </>
  );
}

/** Right-panel "Comments" tab. */
export function CommentsPanel() {
  return <CommentsPanelView />;
}
