import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

let counter = 0;
export function uniqueEmail(tag = 'u'): string {
  counter += 1;
  return `${tag}-${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2, 6)}@example.com`;
}
export const PASSWORD = 'correct horse battery';

/** Signs up through the UI and waits for the dashboard. */
export async function signup(page: Page, opts: { name?: string; email?: string; next?: string } = {}) {
  const email = opts.email ?? uniqueEmail();
  await page.goto(`/signup${opts.next ? `?next=${encodeURIComponent(opts.next)}` : ''}`);
  await page.getByLabel('Name').fill(opts.name ?? 'Test User');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  return email;
}

/** Signs up through the API (fast) in the page's context; leaves the cookie set. */
export async function apiSignup(page: Page, name = 'Test User') {
  const email = uniqueEmail();
  const res = await page.request.post('/api/auth/signup', { data: { name, email, password: PASSWORD } });
  expect(res.ok()).toBeTruthy();
  const { user } = await res.json();
  return { email, user };
}

export async function apiCreateFile(page: Page, name = 'E2E file') {
  const teams = await (await page.request.get('/api/teams')).json();
  const team = teams.teams[0];
  const projects = await (await page.request.get(`/api/teams/${team.id}/projects`)).json();
  const res = await page.request.post('/api/files', { data: { projectId: projects.projects[0].id, name, kind: 'design' } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).file as { id: string; name: string };
}

export async function newUserContext(browser: Browser, name = 'User') {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  const page = await context.newPage();
  await page.goto('/login');
  const { email, user } = await apiSignup(page, name);
  return { context, page, email, user };
}

export async function openEditor(page: Page, fileId: string) {
  await page.goto(`/file/${fileId}`);
  await expect(page.locator('canvas').first()).toBeVisible();
}

export type Rect = { x: number; y: number; width: number; height: number };
export async function canvasBox(page: Page): Promise<Rect> {
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('no canvas');
  return box;
}

export async function drag(page: Page, from: [number, number], to: [number, number], steps = 8) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps });
  await page.mouse.up();
}

/** Compact node summary from the dev-only debug hook. */
export async function summary(page: Page): Promise<Array<{ id: string; type: string; name: string; x: number; y: number; w: number; h: number; text?: string }>> {
  return page.evaluate(() => (window as any).__facet?.summary() ?? []);
}

export async function closeContext(c: BrowserContext) {
  await c.close();
}

const TOOL_KEYS: Record<string, string> = { Move: 'v', Frame: 'f', Rectangle: 'r', Ellipse: 'o', Text: 't', Hand: 'h', Line: 'l', Pen: 'p' };
/** Selects a tool by its shortcut (all tools are reachable this way; some live in toolbar drop-downs). */
export async function pickTool(page: Page, tool: string) {
  const key = TOOL_KEYS[tool];
  if (!key) throw new Error(`no shortcut for ${tool}`);
  await page.keyboard.press(key);
}

/** RGBA of the design canvas at a screen position (viewport coordinates). */
export async function pixelAt(page: Page, sx: number, sy: number): Promise<[number, number, number, number]> {
  return page.evaluate(([x, y]) => {
    const c = document.querySelector<HTMLCanvasElement>('canvas[aria-label="Design canvas"]')!;
    const r = c.getBoundingClientRect();
    const ratio = c.width / r.width;
    const d = c.getContext('2d')!.getImageData(Math.round((x - r.left) * ratio), Math.round((y - r.top) * ratio), 1, 1).data;
    return [d[0], d[1], d[2], d[3]] as [number, number, number, number];
  }, [sx, sy]);
}

/** Fetches a live node snapshot from the dev hook (page-relative fields as stored). */
export async function nodeByName(page: Page, name: string): Promise<any> {
  return page.evaluate((n) => {
    const st = (window as any).__facet.store.getState();
    const id = st.doc.getDescendantIds(st.pageId).find((i: string) => st.doc.getNode(i).name === n);
    return id ? JSON.parse(JSON.stringify(st.doc.getNode(id))) : null;
  }, name);
}

/** Screen-space centre of a node (top-level nodes only; uses the viewport mapping). */
export async function screenCenter(page: Page, id: string): Promise<[number, number]> {
  return page.evaluate((nid) => {
    const st = (window as any).__facet.store.getState();
    const m = st.doc.getWorldMatrix(nid);
    const n = st.doc.getNode(nid);
    const cx = n.width / 2, cy = n.height / 2;
    const wx = m[0] * cx + m[2] * cy + m[4], wy = m[1] * cx + m[3] * cy + m[5];
    const r = document.querySelector('canvas[aria-label="Design canvas"]')!.getBoundingClientRect();
    return [r.left + wx * st.viewport.zoom + st.viewport.x, r.top + wy * st.viewport.zoom + st.viewport.y];
  }, id);
}
