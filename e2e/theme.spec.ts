import { expect, test } from '@playwright/test';
import { apiSignup } from './helpers';

const theme = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.dataset.theme);

test.describe('night and day toggle', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await page.evaluate(() => localStorage.setItem('facet.theme', 'light'));
    await apiSignup(page, 'Theme User');
  });

  test('dashboard toggle flips the theme and it carries into a board', async ({ page }) => {
    await page.goto('/drafts');
    expect(await theme(page)).toBe('light');
    await page.getByRole('button', { name: 'Switch to night mode' }).click();
    expect(await theme(page)).toBe('dark');
    await page.screenshot({ path: 'test-results/theme/dashboard-dark.png' });

    await page.getByRole('button', { name: 'New board' }).first().click();
    await expect(page).toHaveURL(/\/board\//);
    await expect(page.locator('canvas').first()).toBeVisible();
    expect(await theme(page)).toBe('dark');
    const canvas = page.locator('.bd-canvas');
    await canvas.click({ position: { x: 700, y: 400 } });
    await page.keyboard.press('s');
    await canvas.click({ position: { x: 700, y: 400 } });
    await page.keyboard.press('Escape');

    // marker ink is drawn light at night (stored as the default black ink)
    const box = (await canvas.boundingBox())!;
    await page.getByRole('button', { name: 'Marker', exact: true }).click();
    await page.mouse.move(box.x + 200, box.y + 650);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 200 + i * 30, box.y + 650, { steps: 2 });
    await page.mouse.up();
    await page.keyboard.press('Escape');
    await page.mouse.click(box.x + 1200, box.y + 200);
    const inkAt = () =>
      page.evaluate(([x, y]) => {
        const c = document.querySelector<HTMLCanvasElement>('.bd-canvas-el')!;
        const r = c.getBoundingClientRect();
        const k = c.width / r.width;
        const d = c.getContext('2d')!.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data;
        return (d[0] + d[1] + d[2]) / 3;
      }, [350, 650]);
    await expect.poll(inkAt).toBeGreaterThan(200);
    await page.screenshot({ path: 'test-results/theme/board-dark.png' });

    // board toggle switches back, and the choice survives a reload
    await page.getByRole('button', { name: 'Switch to day mode' }).click();
    expect(await theme(page)).toBe('light');
    await expect.poll(inkAt).toBeLessThan(60);
    await page.screenshot({ path: 'test-results/theme/board-light.png' });
    await page.reload();
    await expect(page.locator('canvas').first()).toBeVisible();
    expect(await theme(page)).toBe('light');
  });
});
