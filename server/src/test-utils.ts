// Helpers for server tests: temp data dirs, signed-in clients, multipart bodies, tiny image fixtures.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { FileMeta, Project, Team, User } from '@facet/shared';
import { buildApp, type BuildAppOptions } from './app';

export interface TestServer {
  app: FastifyInstance;
  dataDir: string;
  close(): Promise<void>;
}

export async function startTestServer(opts: Partial<BuildAppOptions> = {}): Promise<TestServer> {
  const dataDir = mkdtempSync(join(tmpdir(), 'facet-test-'));
  const app = buildApp({ dataDir, webDist: null, rateLimit: { max: 10_000, windowMs: 60_000 }, ...opts });
  await app.ready();
  return {
    app,
    dataDir,
    async close() {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

type Json = Record<string, unknown> | unknown[];

export class Client {
  constructor(
    readonly app: FastifyInstance,
    public cookie: string | null = null,
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return this.cookie ? { cookie: this.cookie, ...extra } : extra;
  }

  get(url: string): Promise<LightMyRequestResponse> {
    return this.app.inject({ method: 'GET', url, headers: this.headers() });
  }
  post(url: string, body: Json = {}): Promise<LightMyRequestResponse> {
    return this.app.inject({ method: 'POST', url, headers: this.headers({ 'content-type': 'application/json' }), payload: JSON.stringify(body) });
  }
  patch(url: string, body: Json): Promise<LightMyRequestResponse> {
    return this.app.inject({ method: 'PATCH', url, headers: this.headers({ 'content-type': 'application/json' }), payload: JSON.stringify(body) });
  }
  put(url: string, body: Uint8Array, type = 'application/octet-stream'): Promise<LightMyRequestResponse> {
    return this.app.inject({ method: 'PUT', url, headers: this.headers({ 'content-type': type }), payload: Buffer.from(body) });
  }
  del(url: string): Promise<LightMyRequestResponse> {
    return this.app.inject({ method: 'DELETE', url, headers: this.headers() });
  }
  upload(url: string, data: Uint8Array, filename = 'image.png', mime = 'image/png', field = 'file') {
    const { body, contentType } = multipartBody(field, filename, mime, data);
    return this.app.inject({ method: 'POST', url, headers: this.headers({ 'content-type': contentType }), payload: body });
  }

  // typed shortcuts (assert success)
  async json<T>(res: Promise<LightMyRequestResponse>, status = 200): Promise<T> {
    const r = await res;
    if (r.statusCode !== status) throw new Error(`expected ${status}, got ${r.statusCode}: ${r.body}`);
    return r.json() as T;
  }
  async teams(): Promise<Team[]> {
    return (await this.json<{ teams: Team[] }>(this.get('/api/teams'))).teams;
  }
  async personalTeam(): Promise<Team> {
    return (await this.teams()).find((t) => t.personal)!;
  }
  async drafts(): Promise<Project> {
    const team = await this.personalTeam();
    const { projects } = await this.json<{ projects: Project[] }>(this.get(`/api/teams/${team.id}/projects`));
    return projects.find((p) => p.isDrafts)!;
  }
  async createFile(projectId: string, name?: string): Promise<FileMeta> {
    return (await this.json<{ file: FileMeta }>(this.post('/api/files', name ? { projectId, name } : { projectId }))).file;
  }
  async createTeam(name: string): Promise<Team> {
    return (await this.json<{ team: Team }>(this.post('/api/teams', { name }))).team;
  }
  async createProject(teamId: string, name: string): Promise<Project> {
    return (await this.json<{ project: Project }>(this.post('/api/projects', { teamId, name }))).project;
  }
  async listFiles(query = ''): Promise<FileMeta[]> {
    return (await this.json<{ files: FileMeta[] }>(this.get(`/api/files${query}`))).files;
  }
}

export function cookieFrom(res: LightMyRequestResponse): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const c = list.find((s) => s.startsWith('facet_session='));
  if (!c) throw new Error('no session cookie');
  return c.split(';')[0];
}

let counter = 0;
export async function signup(app: FastifyInstance, name = 'User'): Promise<Client & { user: User }> {
  const email = `${name.toLowerCase().replace(/\W/g, '')}${++counter}@example.com`;
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ email, name, password: 'correct horse' }),
  });
  if (res.statusCode !== 200) throw new Error(`signup failed: ${res.body}`);
  const client = new Client(app, cookieFrom(res)) as Client & { user: User };
  client.user = res.json().user;
  return client;
}

export function multipartBody(field: string, filename: string, mime: string, data: Uint8Array) {
  const boundary = `----facet${Math.random().toString(16).slice(2)}`;
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`;
  const body = Buffer.concat([Buffer.from(head), Buffer.from(data), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

// ---- image fixtures (headers only; enough for sniffing and size parsing) ----

const u32be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

export function pngBytes(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...u32be(width), ...u32be(height), 8, 6, 0, 0, 0,
    0, 0, 0, 0, // fake CRC
    0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}

export function jpegBytes(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xdb, 0x00, 0x04, 0x00, 0x00, // tiny DQT segment
    0xff, 0xc0, 0x00, 0x11, 0x08, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255, 3,
    1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    0xff, 0xd9,
  ]);
}

export function gifBytes(width: number, height: number): Uint8Array {
  return new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width & 255, width >> 8, height & 255, height >> 8, 0, 0, 0, 0x3b]);
}

function riff(chunk: string, payload: number[]): Uint8Array {
  const data = [...Buffer.from(chunk), payload.length & 255, (payload.length >> 8) & 255, 0, 0, ...payload];
  const size = 4 + data.length;
  return new Uint8Array([...Buffer.from('RIFF'), size & 255, (size >> 8) & 255, 0, 0, ...Buffer.from('WEBP'), ...data, 0, 0, 0, 0]);
}

export function webpVp8xBytes(width: number, height: number): Uint8Array {
  const w = width - 1;
  const h = height - 1;
  return riff('VP8X', [0, 0, 0, 0, w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255]);
}

export function webpVp8lBytes(width: number, height: number): Uint8Array {
  const v = (width - 1) | ((height - 1) << 14);
  return riff('VP8L', [0x2f, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255, 0, 0, 0, 0, 0]);
}

export function webpVp8Bytes(width: number, height: number): Uint8Array {
  return riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, width & 255, (width >> 8) & 0x3f, height & 255, (height >> 8) & 0x3f, 0, 0]);
}
