// File content storage: merged Yjs state, versions (snapshots) and version restore.
// Every write path (HTTP PUT, realtime sync, restore) goes through `saveUpdate`, which merges and never overwrites.
import * as Y from 'yjs';
import { nanoid } from 'nanoid';
import { FacetDoc, type Version } from '@facet/shared';
import type { Db } from './db';
import { badRequest, notFound } from './errors';

export const AUTO_VERSION_LABEL = 'Autosave';
export const BEFORE_RESTORE_LABEL = 'Before restore';

interface VersionRow {
  id: string;
  file_id: string;
  label: string;
  kind: 'auto' | 'named';
  created_by: string | null;
  created_by_name: string | null;
  created_at: number;
}

function toVersion(r: VersionRow): Version {
  return {
    id: r.id,
    fileId: r.file_id,
    label: r.label,
    kind: r.kind,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    createdAt: r.created_at,
  };
}

export type RestoreListener = (fileId: string, update: Uint8Array) => void;

export class ContentStore {
  private restoreListeners = new Set<RestoreListener>();

  constructor(
    private readonly db: Db,
    private readonly now: () => number,
    private readonly autoVersionIntervalMs: number,
  ) {}

  /** Content of a brand-new file: an empty FacetDoc with one page. */
  static initialState(): Uint8Array {
    const doc = FacetDoc.create();
    const state = doc.encodeState();
    doc.destroy();
    return state;
  }

  /** Throws 400 unless `update` is a decodable Yjs update. */
  static validateUpdate(update: Uint8Array): void {
    if (update.byteLength === 0) throw badRequest('Body is empty', 'invalid_update');
    const scratch = new Y.Doc();
    try {
      Y.applyUpdate(scratch, update);
    } catch {
      throw badRequest('Body is not a valid Yjs update', 'invalid_update');
    } finally {
      scratch.destroy();
    }
  }

  init(fileId: string, state: Uint8Array): void {
    this.db.run('INSERT INTO file_content (file_id, updated_at, state) VALUES (?, ?, ?)', fileId, this.now(), state);
  }

  load(fileId: string): Uint8Array | null {
    const row = this.db.get<{ state: Uint8Array }>('SELECT state FROM file_content WHERE file_id = ?', fileId);
    return row ? row.state : null;
  }

  /**
   * Merges `update` into the stored state, bumps the file's updatedAt and creates an auto version when the last one is
   * older than the interval. Validates the update first. Synchronous, so it is atomic with respect to other requests.
   */
  saveUpdate(fileId: string, update: Uint8Array, userId: string | null): { updatedAt: number } {
    ContentStore.validateUpdate(update);
    return this.db.tx(() => {
      const file = this.db.get<{ created_at: number; last_auto_version_at: number | null }>(
        'SELECT created_at, last_auto_version_at FROM files WHERE id = ?',
        fileId,
      );
      if (!file) throw notFound('File');
      const stored = this.load(fileId);
      let merged: Uint8Array;
      try {
        merged = stored ? Y.mergeUpdates([stored, update]) : update;
      } catch {
        throw badRequest('Body is not a valid Yjs update', 'invalid_update');
      }
      const t = this.now();
      this.db.run(
        `INSERT INTO file_content (file_id, updated_at, state) VALUES (?, ?, ?)
         ON CONFLICT(file_id) DO UPDATE SET updated_at = excluded.updated_at, state = excluded.state`,
        fileId,
        t,
        merged,
      );
      this.db.run('UPDATE files SET updated_at = ? WHERE id = ?', t, fileId);
      const since = file.last_auto_version_at ?? file.created_at;
      if (t - since >= this.autoVersionIntervalMs) {
        this.insertVersion(fileId, AUTO_VERSION_LABEL, 'auto', userId, merged);
        this.db.run('UPDATE files SET last_auto_version_at = ? WHERE id = ?', t, fileId);
      }
      return { updatedAt: t };
    });
  }

  private insertVersion(
    fileId: string,
    label: string,
    kind: 'auto' | 'named',
    userId: string | null,
    state: Uint8Array,
  ): string {
    const id = nanoid(16);
    this.db.run(
      'INSERT INTO versions (id, file_id, label, kind, created_by, created_at, state) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id,
      fileId,
      label,
      kind,
      userId,
      this.now(),
      state,
    );
    return id;
  }

  createVersion(fileId: string, label: string, kind: 'auto' | 'named', userId: string | null): Version {
    const state = this.load(fileId);
    if (!state) throw notFound('File content');
    const id = this.insertVersion(fileId, label, kind, userId, state);
    return this.getVersion(fileId, id)!;
  }

  getVersion(fileId: string, versionId: string): Version | null {
    const row = this.db.get<VersionRow>(
      `SELECT v.id, v.file_id, v.label, v.kind, v.created_by, u.name AS created_by_name, v.created_at
         FROM versions v LEFT JOIN users u ON u.id = v.created_by
        WHERE v.file_id = ? AND v.id = ?`,
      fileId,
      versionId,
    );
    return row ? toVersion(row) : null;
  }

  listVersions(fileId: string): Version[] {
    return this.db
      .all<VersionRow>(
        `SELECT v.id, v.file_id, v.label, v.kind, v.created_by, u.name AS created_by_name, v.created_at
           FROM versions v LEFT JOIN users u ON u.id = v.created_by
          WHERE v.file_id = ? ORDER BY v.created_at DESC, v.rowid DESC`,
        fileId,
      )
      .map(toVersion);
  }

  loadVersion(fileId: string, versionId: string): Uint8Array | null {
    const row = this.db.get<{ state: Uint8Array }>(
      'SELECT state FROM versions WHERE file_id = ? AND id = ?',
      fileId,
      versionId,
    );
    return row ? row.state : null;
  }

  /**
   * Saves a "Before restore" version, then applies an update that turns the live document into the snapshot. Returns
   * that update (live sessions receive it via `onRestore` so connected clients converge).
   */
  restore(fileId: string, versionId: string, userId: string): Uint8Array {
    const snapshot = this.loadVersion(fileId, versionId);
    if (!snapshot) throw notFound('Version');
    const update = this.db.tx(() => {
      const live = this.load(fileId) ?? new Uint8Array();
      this.insertVersion(fileId, BEFORE_RESTORE_LABEL, 'auto', userId, live);
      const u = computeRestoreUpdate(live, snapshot);
      this.saveUpdateNoVersion(fileId, u);
      return u;
    });
    // emitted after commit so listeners see the stored state
    this.emitRestore(fileId, update);
    return update;
  }

  /** Merge path used by restore: same as saveUpdate but never creates an auto version. */
  private saveUpdateNoVersion(fileId: string, update: Uint8Array): void {
    const stored = this.load(fileId);
    const merged = stored ? Y.mergeUpdates([stored, update]) : update;
    const t = this.now();
    this.db.run('UPDATE file_content SET updated_at = ?, state = ? WHERE file_id = ?', t, merged, fileId);
    this.db.run('UPDATE files SET updated_at = ? WHERE id = ?', t, fileId);
  }

  onRestore(listener: RestoreListener): () => void {
    this.restoreListeners.add(listener);
    return () => this.restoreListeners.delete(listener);
  }

  private emitRestore(fileId: string, update: Uint8Array): void {
    for (const l of this.restoreListeners) {
      try {
        l(fileId, update);
      } catch {
        /* a broken listener must not affect others */
      }
    }
  }
}

const sameJSON = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Makes the top-level map `target` hold exactly the entries of `source` (plain JSON values). */
function syncPlainMap(target: Y.Map<unknown>, source: Y.Map<unknown>): void {
  for (const key of Array.from(target.keys())) if (!source.has(key)) target.delete(key);
  source.forEach((value, key) => {
    const v = value instanceof Y.AbstractType ? value.toJSON() : value;
    const cur = target.get(key);
    if (!target.has(key) || !sameJSON(cur instanceof Y.AbstractType ? cur.toJSON() : cur, v)) target.set(key, v);
  });
}

/**
 * Computes a Yjs update that, applied on top of `liveState`, makes the document equal to `snapshotState`.
 * Nodes are Y.Maps of plain values: we delete extra nodes/keys and set every differing key, so concurrent clients
 * holding the live state converge on the snapshot.
 */
export function computeRestoreUpdate(liveState: Uint8Array, snapshotState: Uint8Array): Uint8Array {
  const live = new Y.Doc();
  const snap = new Y.Doc();
  try {
    if (liveState.byteLength) Y.applyUpdate(live, liveState);
    Y.applyUpdate(snap, snapshotState);
    const before = Y.encodeStateVector(live);
    live.transact(() => {
      const liveNodes = live.getMap<Y.Map<unknown>>('nodes');
      const snapNodes = snap.getMap<Y.Map<unknown>>('nodes');
      for (const id of Array.from(liveNodes.keys())) if (!snapNodes.has(id)) liveNodes.delete(id);
      snapNodes.forEach((snapNode, id) => {
        const data = snapNode.toJSON() as Record<string, unknown>;
        const liveNode = liveNodes.get(id);
        if (liveNode instanceof Y.Map) {
          for (const key of Array.from(liveNode.keys())) if (!(key in data)) liveNode.delete(key);
          for (const [key, value] of Object.entries(data)) {
            if (!liveNode.has(key) || !sameJSON(liveNode.get(key), value)) liveNode.set(key, value);
          }
        } else {
          const fresh = new Y.Map<unknown>();
          for (const [key, value] of Object.entries(data)) fresh.set(key, value);
          liveNodes.set(id, fresh);
        }
      });
      syncPlainMap(live.getMap('styles'), snap.getMap('styles'));
      syncPlainMap(live.getMap('comments'), snap.getMap('comments'));
      syncPlainMap(live.getMap('meta'), snap.getMap('meta'));
    }, 'facet-restore');
    return Y.encodeStateAsUpdate(live, before);
  } finally {
    live.destroy();
    snap.destroy();
  }
}
