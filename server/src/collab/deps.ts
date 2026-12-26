// Owned by Backend. What the realtime sync server (server/src/collab/**) gets from the rest of the server.
// All functions are synchronous (node:sqlite is synchronous); callers may still `await` them.
import type { Role, User } from '@facet/shared';

export interface CollabDeps {
  /** Resolves the signed-in user from a raw `Cookie` header (the `facet_session` cookie). Null when not signed in. */
  authenticate(rawCookieHeader: string | undefined): User | null;
  /** Effective role on a file (same rules as HTTP). Null = no access; respond as if the file does not exist. */
  getFileRole(userId: string, fileId: string): Role | null;
  /** Full merged Yjs state of a file, or null when the file does not exist. */
  loadState(fileId: string): Uint8Array | null;
  /**
   * Merges a Yjs update into stored state (same path as `PUT /content`: validates, never overwrites, bumps
   * updatedAt and creates periodic auto versions). Throws an HttpError (400 invalid_update / 404) on bad input.
   */
  saveUpdate(fileId: string, update: Uint8Array, userId: string | null): { updatedAt: number };
  /**
   * Subscribes to version restores. `update` turns the previous live state into the restored snapshot and is already
   * persisted; apply it to the in-memory doc and broadcast it to connected clients. Returns an unsubscribe function.
   */
  onRestore(listener: (fileId: string, update: Uint8Array) => void): () => void;
}
