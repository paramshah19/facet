// Talks to a running Facet over its normal HTTP API, signed in with a connection key.
import * as Y from 'yjs';
import { FacetDoc, type FileMeta, type Project, type Team, type User } from '@facet/shared';

export class FacetError extends Error {}

export const SNAPSHOT_LABEL = 'Before agent edit';

export class FacetClient {
  readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly key: string,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async request(method: string, path: string, body?: { json?: unknown; bytes?: Uint8Array }): Promise<Response> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.key}` };
    let payload: string | Buffer | undefined;
    if (body?.bytes) {
      headers['content-type'] = 'application/octet-stream';
      payload = Buffer.from(body.bytes);
    } else if (body?.json !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body.json);
    }
    let res: Response;
    try {
      res = await fetch(this.baseUrl + path, { method, headers, body: payload });
    } catch {
      throw new FacetError(`Could not reach Facet at ${this.baseUrl}. Open the Facet app (or run "npm run dev" in apps/free-figma) and try again.`);
    }
    if (res.ok) return res;
    let message = `Facet answered ${res.status}`;
    try {
      const j = (await res.json()) as { error?: { message?: string } };
      if (j.error?.message) message = j.error.message;
    } catch {
      /* keep the status message */
    }
    if (res.status === 401) message = 'Facet did not accept the connection key. Create a new one in Facet > Settings > Connect an agent and update FACET_KEY.';
    throw new FacetError(message);
  }

  private async json<T>(method: string, path: string, json?: unknown): Promise<T> {
    return (await (await this.request(method, path, json === undefined ? undefined : { json })).json()) as T;
  }

  async me(): Promise<User> {
    return (await this.json<{ user: User }>('GET', '/api/auth/me')).user;
  }

  async listBoards(query?: string): Promise<FileMeta[]> {
    const q = query ? `&q=${encodeURIComponent(query)}` : '';
    const { files } = await this.json<{ files: FileMeta[] }>('GET', `/api/files?sort=updated${q}`);
    return files.filter((f) => f.kind === 'board');
  }

  async getFile(fileId: string): Promise<FileMeta> {
    return (await this.json<{ file: FileMeta }>('GET', `/api/files/${encodeURIComponent(fileId)}`)).file;
  }

  /** The user's personal "Drafts" project, where new boards go unless a project is given. */
  async draftsProjectId(): Promise<string> {
    const { teams } = await this.json<{ teams: Team[] }>('GET', '/api/teams');
    const personal = teams.find((t) => t.personal) ?? teams[0];
    if (!personal) throw new FacetError('No team found for this account.');
    const { projects } = await this.json<{ projects: Project[] }>('GET', `/api/teams/${personal.id}/projects`);
    const drafts = projects.find((p) => p.isDrafts) ?? projects[0];
    if (!drafts) throw new FacetError('No project found for this account.');
    return drafts.id;
  }

  async createBoard(name: string, projectId?: string): Promise<FileMeta> {
    const pid = projectId ?? (await this.draftsProjectId());
    return (await this.json<{ file: FileMeta }>('POST', '/api/files', { projectId: pid, name, kind: 'board' })).file;
  }

  /** Saves edits that are still inside the live room's save delay, so what we read is current. */
  async flush(fileId: string): Promise<void> {
    await this.json('POST', `/api/files/${encodeURIComponent(fileId)}/sync/flush`, {});
  }

  async load(fileId: string): Promise<FacetDoc> {
    await this.flush(fileId);
    const res = await this.request('GET', `/api/files/${encodeURIComponent(fileId)}/content`);
    return FacetDoc.fromState(new Uint8Array(await res.arrayBuffer()));
  }

  async snapshot(fileId: string, label = SNAPSHOT_LABEL): Promise<void> {
    await this.json('POST', `/api/files/${encodeURIComponent(fileId)}/versions`, { label });
  }

  /** Sends only what changed. If the board is open in Facet, it appears there right away. */
  async pushLive(fileId: string, update: Uint8Array): Promise<void> {
    await this.request('PUT', `/api/files/${encodeURIComponent(fileId)}/content/live`, { bytes: update });
  }

  /** Reads a board, for tools that only look. */
  async read<T>(fileId: string, fn: (doc: FacetDoc, file: FileMeta) => T): Promise<T> {
    const file = await this.getFile(fileId);
    if (file.kind !== 'board') throw new FacetError(`"${file.name}" is a design file, not a board. Agents can only use boards.`);
    const doc = await this.load(fileId);
    try {
      return fn(doc, file);
    } finally {
      doc.destroy();
    }
  }

  /**
   * Makes a change to a board: checks you can edit it, saves a "Before agent edit" version (so you can undo it from
   * version history), applies `fn`, and sends just the difference.
   */
  async edit<T>(fileId: string, fn: (doc: FacetDoc, file: FileMeta) => T): Promise<T> {
    const file = await this.getFile(fileId);
    if (file.kind !== 'board') throw new FacetError(`"${file.name}" is a design file, not a board. Agents can only use boards.`);
    if (file.role === 'viewer') throw new FacetError(`You only have view access to "${file.name}", so your agent cannot change it.`);
    if (file.deletedAt) throw new FacetError(`"${file.name}" is in the trash.`);
    const doc = await this.load(fileId);
    try {
      const before = Y.encodeStateVector(doc.ydoc);
      const result = fn(doc, file); // work on our own copy first: if the request is invalid nothing is saved or sent
      const delta = Y.encodeStateAsUpdate(doc.ydoc, before);
      await this.snapshot(fileId); // the server still has the old content, so this is the "before" copy
      await this.pushLive(fileId, delta);
      return result;
    } finally {
      doc.destroy();
    }
  }
}
