import { expect, test } from '@playwright/test';
import { apiCreateFile, apiSignup, canvasBox, drag, openEditor, pickTool, summary } from './helpers';

const pick = pickTool;

test.describe('editor core', () => {
  let fileId = '';
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await apiSignup(page, 'Editor User');
    fileId = (await apiCreateFile(page, 'Core file')).id;
    await openEditor(page, fileId);
  });

  test('draw frame, rectangle, ellipse and text; move; resize; undo/redo; reload persists', async ({ page }) => {
    const box = await canvasBox(page);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;

    await pick(page, 'Frame');
    await drag(page, [cx - 300, cy - 200], [cx + 100, cy + 150]);
    await pick(page, 'Rectangle');
    await drag(page, [cx - 250, cy - 150], [cx - 150, cy - 80]);
    await pick(page, 'Ellipse');
    await drag(page, [cx - 100, cy - 150], [cx, cy - 60]);

    await pick(page, 'Text');
    await page.mouse.click(cx - 250, cy + 40);
    await page.keyboard.type('Hello Facet');
    await page.keyboard.press('Escape');

    let nodes = await summary(page);
    const types = nodes.map((n) => n.type);
    expect(types).toEqual(expect.arrayContaining(['frame', 'rectangle', 'ellipse', 'text']));
    expect(nodes.find((n) => n.type === 'text')?.text).toBe('Hello Facet');
    const rect = nodes.find((n) => n.type === 'rectangle')!;
    expect(rect.parent).toBeDefined();

    // move the rectangle with the mouse
    await pick(page, 'Move');
    const before = { x: rect.x, y: rect.y };
    await drag(page, [cx - 200, cy - 115], [cx - 140, cy - 85]);
    nodes = await summary(page);
    const moved = nodes.find((n) => n.id === rect.id)!;
    expect(moved.x).toBeGreaterThan(before.x + 30);
    expect(moved.y).toBeGreaterThan(before.y + 15);

    // resize with the se handle: node is selected, handle is at its bottom-right corner
    const wBefore = moved.w;
    const zoom = await page.evaluate(() => (window as any).__facet.store.getState().viewport.zoom);
    const vp = await page.evaluate(() => (window as any).__facet.store.getState().viewport);
    const fr = nodes.find((n) => n.type === 'frame')!;
    const sx = box.x + (fr.x + moved.x + moved.w) * zoom + vp.x;
    const sy = box.y + (fr.y + moved.y + moved.h) * zoom + vp.y;
    await drag(page, [sx, sy], [sx + 40, sy + 20]);
    nodes = await summary(page);
    expect(nodes.find((n) => n.id === rect.id)!.w).toBeGreaterThan(wBefore + 20);

    // undo walks back through steps; redo replays
    const countAll = (await summary(page)).length;
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    // resize + move undone
    const afterUndo = (await summary(page)).find((n) => n.id === rect.id)!;
    expect(afterUndo.w).toBeCloseTo(wBefore - 0, 0);
    expect(afterUndo.x).toBeCloseTo(before.x, 0);
    await page.keyboard.press('Control+Shift+z');
    await page.keyboard.press('Control+Shift+z');
    expect((await summary(page)).find((n) => n.id === rect.id)!.w).toBeGreaterThan(wBefore + 20);
    expect((await summary(page)).length).toBe(countAll);

    // wait for the save indicator, reload, same tree
    await expect(page.getByText(/^Saved$/i).first()).toBeVisible({ timeout: 15_000 });
    const snapshot = JSON.stringify((await summary(page)).map(({ id, ...r }) => r));
    await page.reload();
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect.poll(async () => (await summary(page)).length).toBe(countAll);
    expect(JSON.stringify((await summary(page)).map(({ id, ...r }) => r))).toBe(snapshot);
  });

  test('text: first undo reverts text, second removes the layer (by design)', async ({ page }) => {
    const box = await canvasBox(page);
    await pick(page, 'Text');
    await page.mouse.click(box.x + 300, box.y + 200);
    await page.keyboard.type('Undo me');
    await page.keyboard.press('Escape');
    expect((await summary(page)).filter((n) => n.type === 'text')).toHaveLength(1);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await summary(page)).filter((n) => n.type === 'text').length).toBe(0);
    await page.keyboard.press('Control+Shift+z');
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => (await summary(page)).filter((n) => n.type === 'text').length).toBe(1);
  });

  test('layers panel: rename and hide', async ({ page }) => {
    const box = await canvasBox(page);
    await pick(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 420, box.y + 300]);
    const layers = page.getByRole('region', { name: 'Layers' });
    await expect(layers).toBeVisible();
    const row = layers.getByRole('treeitem', { name: 'Rectangle' }).first();
    await expect(row).toBeVisible();
    await row.dblclick();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Hero box');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await summary(page)).map((n) => n.name)).toContain('Hero box');

    await page.getByRole('button', { name: /Hide Hero box|Hide layer/i }).first().click();
    const hidden = await page.evaluate(() => {
      const st = (window as any).__facet.store.getState();
      const id = st.doc.getDescendantIds(st.pageId).find((i: string) => st.doc.getNode(i).name === 'Hero box');
      return st.doc.getNode(id).visible;
    });
    expect(hidden).toBe(false);
  });
});
