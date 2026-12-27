// End to end: a real Facet server over HTTP, the real MCP server, and an MCP client calling the tools like an agent does.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { FileMeta, Version } from '@facet/shared';
import { signup, startTestServer, type TestServer } from '../../server/src/test-utils';
import { FacetClient } from './client';
import { createFacetMcpServer } from './server';

let ts: TestServer;
let baseUrl: string;
let owner: Awaited<ReturnType<typeof signup>>;
let secret: string;
let claude: Client;

async function connect(url: string, key: string): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createFacetMcpServer(new FacetClient(url, key)).connect(b);
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(a);
  return c;
}

async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const res = (await c.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
  const text = res.content[0].text;
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain message */
  }
  return { isError: !!res.isError, text, data };
}

beforeAll(async () => {
  ts = await startTestServer();
  await ts.app.listen({ port: 0, host: '127.0.0.1' });
  const addr = ts.app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  baseUrl = `http://127.0.0.1:${addr.port}`;
  owner = await signup(ts.app, 'Param');
  secret = (await owner.json<{ secret: string }>(owner.post('/api/keys', { name: 'Claude' }))).secret;
  claude = await connect(baseUrl, secret);
});
afterAll(async () => {
  await claude.close();
  await ts.close();
});

const versions = async (fileId: string) => (await owner.json<{ versions: Version[] }>(owner.get(`/api/files/${fileId}/versions`))).versions;
const snapshots = async (fileId: string) => (await versions(fileId)).filter((v) => v.label === 'Before agent edit');

describe('Facet MCP server', () => {
  it('lists the tools an agent needs', async () => {
    const { tools } = await claude.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['add_connectors', 'add_sections', 'add_shapes', 'add_stickies', 'create_board', 'delete_items', 'facet_status', 'get_board', 'list_boards', 'update_item'].sort(),
    );
    expect(tools.find((t) => t.name === 'delete_items')?.annotations?.destructiveHint).toBe(true);
    expect(tools.find((t) => t.name === 'get_board')?.annotations?.readOnlyHint).toBe(true);
  });

  it('facet_status says who it is signed in as', async () => {
    const r = await call(claude, 'facet_status');
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ connected: true, user: owner.user.email });
  });

  it('creates a board, adds things, reads them back, edits and deletes', async () => {
    const created = await call(claude, 'create_board', { name: 'Launch plan' });
    expect(created.isError).toBe(false);
    const fileId: string = created.data.id;

    // it is a real board in the app
    const files = (await owner.json<{ files: FileMeta[] }>(owner.get('/api/files?sort=updated'))).files;
    expect(files.find((f) => f.id === fileId)).toMatchObject({ kind: 'board', name: 'Launch plan' });

    const stickies = await call(claude, 'add_stickies', {
      fileId,
      items: [{ text: 'Pick a name', color: 'yellow' }, { text: 'Build landing page', color: 'blue' }, { text: 'Tell friends', color: 'green' }],
    });
    expect(stickies.isError).toBe(false);
    expect(stickies.data.created).toHaveLength(3);

    const shapes = await call(claude, 'add_shapes', { fileId, items: [{ text: 'Launch', shapeType: 'ellipse', color: 'pink' }] });
    const [launch] = shapes.data.created as string[];
    const arrows = await call(claude, 'add_connectors', {
      fileId,
      items: (stickies.data.created as string[]).map((id) => ({ from: id, to: launch })),
    });
    expect(arrows.data.created).toHaveLength(3);

    const board = await call(claude, 'get_board', { fileId });
    expect(board.data.counts).toEqual({ sticky: 3, shape: 1, connector: 3 });
    expect(board.data.nodes.filter((n: any) => n.type === 'sticky').map((n: any) => n.text).sort()).toEqual(
      ['Build landing page', 'Pick a name', 'Tell friends'],
    );

    const [first] = stickies.data.created as string[];
    const upd = await call(claude, 'update_item', { fileId, itemId: first, text: 'Pick a name (done)', color: 'grey' });
    expect(upd.isError).toBe(false);
    const after = await call(claude, 'get_board', { fileId });
    expect(after.data.nodes.find((n: any) => n.id === first)).toMatchObject({ text: 'Pick a name (done)', color: '#d9d9d9' });

    const del = await call(claude, 'delete_items', { fileId, ids: [launch] });
    expect(del.data.deleted).toHaveLength(4); // the shape + its 3 arrows
    const last = await call(claude, 'get_board', { fileId });
    expect(last.data.counts).toEqual({ sticky: 3 });
  });

  it('saves a "Before agent edit" version for every change, and one restores the board to how it was', async () => {
    const { data } = await call(claude, 'create_board', { name: 'Undo test' });
    const fileId: string = data.id;
    expect(await snapshots(fileId)).toHaveLength(0);

    await call(claude, 'add_stickies', { fileId, items: [{ text: 'one' }] });
    expect(await snapshots(fileId)).toHaveLength(1);
    await call(claude, 'add_stickies', { fileId, items: [{ text: 'two' }] });
    const snaps = await snapshots(fileId);
    expect(snaps).toHaveLength(2);
    expect((await call(claude, 'get_board', { fileId })).data.counts.sticky).toBe(2);

    // the newest snapshot holds the board as it was before "two" was added: restoring it undoes that change
    const newest = snaps[0];
    await owner.json(owner.post(`/api/files/${fileId}/versions/${newest.id}/restore`, {}));
    const restored = await call(claude, 'get_board', { fileId });
    expect(restored.data.counts.sticky).toBe(1);
    expect(restored.data.nodes[0].text).toBe('one');
  });

  it('a request Claude gets wrong changes nothing and saves no version', async () => {
    const { data } = await call(claude, 'create_board', { name: 'Bad input' });
    const fileId: string = data.id;
    const bad = await call(claude, 'add_stickies', { fileId, items: [{ text: 'ok' }, { text: 'bad', color: 'chartreuse' }] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/Unknown colour/);
    const arrow = await call(claude, 'add_connectors', { fileId, items: [{ from: 'nope', to: 'nada' }] });
    expect(arrow.isError).toBe(true);
    expect((await call(claude, 'get_board', { fileId })).data.nodes).toHaveLength(0);
    expect(await snapshots(fileId)).toHaveLength(0);
  });

  it('refuses design files, missing files, viewer-only files and other people’s boards', async () => {
    const drafts = await owner.drafts();
    const design = (await owner.json<{ file: FileMeta }>(owner.post('/api/files', { projectId: drafts.id, name: 'A design', kind: 'design' }))).file;
    const d = await call(claude, 'get_board', { fileId: design.id });
    expect(d.isError).toBe(true);
    expect(d.text).toMatch(/design file/);

    const missing = await call(claude, 'get_board', { fileId: 'does-not-exist' });
    expect(missing.isError).toBe(true);

    // a second person's board: this key belongs to Param, who has no access
    const other = await signup(ts.app, 'Other');
    const theirs = await other.createFile((await other.drafts()).id, 'Theirs');
    const r = await call(claude, 'add_stickies', { fileId: theirs.id, items: [{ text: 'sneaky' }] });
    expect(r.isError).toBe(true);
    expect(await snapshots(theirs.id).catch(() => [])).toEqual([]);

    // shared with view-only: reading works, editing is refused with a clear message
    await other.json(other.post(`/api/files/${theirs.id}/shares`, { email: owner.user.email, role: 'viewer' }));
    const readOk = await call(claude, 'get_board', { fileId: theirs.id });
    expect(readOk.isError).toBe(false);
    const writeNo = await call(claude, 'add_stickies', { fileId: theirs.id, items: [{ text: 'sneaky' }] });
    expect(writeNo.isError).toBe(true);
    expect(writeNo.text).toMatch(/view access/);
  });

  it('lists boards and filters by name, and shows only boards', async () => {
    const all = await call(claude, 'list_boards');
    expect(all.data.length).toBeGreaterThan(0);
    const filtered = await call(claude, 'list_boards', { query: 'Launch' });
    expect(filtered.data.map((b: any) => b.name)).toEqual(['Launch plan']);
    expect(all.data.some((b: any) => b.name === 'A design')).toBe(false);
  });

  it('gives a clear message for a wrong key, and when Facet is not running', async () => {
    const wrong = await connect(baseUrl, 'fk_' + 'x'.repeat(43));
    const w = await call(wrong, 'facet_status');
    expect(w.isError).toBe(true);
    expect(w.text).toMatch(/did not accept the connection key/);
    await wrong.close();

    const down = await connect('http://127.0.0.1:1', secret);
    const dn = await call(down, 'facet_status');
    expect(dn.isError).toBe(true);
    expect(dn.text).toMatch(/Could not reach Facet/);
    await down.close();
  });

  it('after the key is revoked, nothing works', async () => {
    const { key, secret: tmp } = await owner.json<{ key: { id: string }; secret: string }>(owner.post('/api/keys', { name: 'temp' }));
    const c = await connect(baseUrl, tmp);
    expect((await call(c, 'facet_status')).isError).toBe(false);
    await owner.del(`/api/keys/${key.id}`);
    expect((await call(c, 'facet_status')).isError).toBe(true);
    await c.close();
  });
});

describe('episode 1 board builder', () => {
  it('builds 13 video-frame sections of 1280x720 with everything inside its frame, over the real connection', async () => {
    const { buildEpisode1Board } = await import('../examples/episode-1-board');
    const fc = new FacetClient(baseUrl, secret);
    const file = await fc.createBoard('Ep1 test');
    const result = await fc.edit(file.id, (doc) => buildEpisode1Board(doc));
    expect(result.sections).toBe(13);

    const board = (await call(claude, 'get_board', { fileId: file.id })).data;
    const sections = board.nodes.filter((n: any) => n.type === 'section');
    expect(sections).toHaveLength(13);
    expect(sections.every((s: any) => s.width === 1280 && s.height === 720)).toBe(true);
    expect(board.counts.connector).toBeGreaterThan(40);

    // every sticky/shape sits fully inside its own frame
    const byId = new Map<string, any>(sections.map((s: any) => [s.id, s]));
    for (const n of board.nodes.filter((x: any) => x.type === 'sticky' || x.type === 'shape')) {
      const s = byId.get(n.section);
      expect(s, `${n.type} "${n.text}" has no frame`).toBeTruthy();
      expect(n.x).toBeGreaterThanOrEqual(s.x);
      expect(n.y).toBeGreaterThanOrEqual(s.y);
      expect(n.x + n.width, `"${n.text}" runs off the right edge`).toBeLessThanOrEqual(s.x + s.width);
      expect(n.y + n.height, `"${n.text}" runs off the bottom edge`).toBeLessThanOrEqual(s.y + s.height);
    }
  });
});
