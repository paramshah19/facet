import { expect, test } from '@playwright/test';
import { apiCreateFile, apiSignup, canvasBox, drag, nodeByName, openEditor, pickTool, pixelAt, screenCenter } from './helpers';

test.describe('canvas rendering details', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await apiSignup(page, 'Render User');
    await openEditor(page, (await apiCreateFile(page, 'Render file')).id);
  });

  test('dashed strokes render with gaps, solid strokes do not', async ({ page }) => {
    const box = await canvasBox(page);
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 500, box.y + 320]);
    const rect = await nodeByName(page, 'Rectangle');
    await page.evaluate((id) => {
      const st = (window as any).__facet.store.getState();
      st.doc.updateNode(id, {
        fills: [],
        strokes: [{ type: 'solid', color: '#000000', opacity: 1, visible: true }],
        strokeWidth: 6,
        strokeAlign: 'center',
        strokeDash: [12, 12],
      });
      st.setSelection([]);
    }, rect.id);
    // sample along the middle of the top edge
    const [cx, cy] = await screenCenter(page, rect.id);
    const topY = cy - 60;
    const sampleRow = async () => {
      const dark: boolean[] = [];
      for (let x = cx - 90; x < cx + 90; x += 2) dark.push((await pixelAt(page, x, topY))[0] < 100);
      return dark;
    };
    const dashed = await sampleRow();
    expect(dashed.some(Boolean)).toBe(true);
    expect(dashed.some((d) => !d)).toBe(true);
    const runs = dashed.filter((d, i) => d !== dashed[i - 1]).length;
    expect(runs).toBeGreaterThan(6); // several dash/gap transitions over 180px

    await page.evaluate((id) => (window as any).__facet.store.getState().doc.updateNode(id, { strokeDash: [] }), rect.id);
    await expect.poll(async () => (await sampleRow()).every(Boolean)).toBe(true);
  });

  test('blend modes change the overlap colour', async ({ page }) => {
    const box = await canvasBox(page);
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 440, box.y + 320]);
    const hex = page.getByRole('textbox', { name: 'Fill color hex' });
    await hex.fill('FF0000');
    await hex.press('Enter');
    await page.keyboard.press('Escape');
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 400, box.y + 260], [box.x + 540, box.y + 380]);
    await page.getByRole('textbox', { name: 'Fill color hex' }).fill('00FF00');
    await page.getByRole('textbox', { name: 'Fill color hex' }).press('Enter');

    const overlap: [number, number] = [box.x + 420, box.y + 290];
    const only: [number, number] = [box.x + 500, box.y + 350]; // green rect only
    await expect.poll(async () => (await pixelAt(page, ...overlap)).slice(0, 3)).toEqual([0, 255, 0]); // normal

    const blend = page.getByRole('combobox', { name: 'Blend mode' });
    await blend.selectOption({ label: 'Multiply' });
    await expect.poll(async () => (await pixelAt(page, ...overlap)).slice(0, 3)).toEqual([0, 0, 0]);
    expect((await pixelAt(page, ...only)).slice(0, 3)).not.toEqual([0, 0, 0]);

    await blend.selectOption({ label: 'Screen' });
    await expect.poll(async () => (await pixelAt(page, ...overlap)).slice(0, 3)).toEqual([255, 255, 0]);

    await blend.selectOption({ label: 'Difference' });
    await expect.poll(async () => (await pixelAt(page, ...overlap)).slice(0, 3)).toEqual([255, 255, 0]);

    await blend.selectOption({ label: 'Darken' });
    await expect.poll(async () => (await pixelAt(page, ...overlap)).slice(0, 3)).toEqual([0, 0, 0]);
  });

  test('rulers toggle with Shift+R and follow the viewport', async ({ page }) => {
    await expect(page.getByTestId('rulers')).toHaveCount(0);
    await page.keyboard.press('Shift+R');
    await expect(page.getByTestId('rulers')).toBeVisible();
    await expect(page.getByTestId('rulers').locator('text').first()).toBeVisible();
    const before = await page.getByTestId('rulers').locator('svg').first().innerHTML();
    await page.mouse.move(600, 500);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -300);
    await page.keyboard.up('Control');
    await expect.poll(async () => page.getByTestId('rulers').locator('svg').first().innerHTML()).not.toBe(before);
    await page.keyboard.press('Shift+R');
    await expect(page.getByTestId('rulers')).toHaveCount(0);
  });
});
