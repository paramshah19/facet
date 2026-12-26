import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { apiCreateFile, apiSignup, canvasBox, drag, openEditor, pickTool, summary } from './helpers';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const NL = String.fromCharCode(10);

async function scan(page: Page, label: string, exclude: string[] = []) {
  // dialogs and menus fade in: measure contrast once their transitions are done
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  let b = new AxeBuilder({ page }).withTags(TAGS);
  for (const e of exclude) b = b.exclude(e);
  const { violations } = await b.analyze();
  const bad = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const line = (n: (typeof bad)[number]['nodes'][number]) => `${n.target.join(' ')} :: ${(n.any[0]?.message ?? n.failureSummary ?? '').slice(0, 190)}`;
  const report = bad.map((v) => [`${v.impact} ${v.id}: ${v.help}`, ...v.nodes.slice(0, 8).map(line)].join(NL)).join(NL);
  if (bad.length) console.log(`AXE ${label}${NL}${report}`);
  expect(bad.length, label).toBe(0);
  const minor = violations.filter((v) => v.impact !== 'serious' && v.impact !== 'critical');
  if (minor.length && process.env.A11Y_VERBOSE) console.log(`AXE-MINOR ${label}: ${minor.map((v) => `${v.impact} ${v.id} (${v.nodes.length})`).join(', ')}`);
  return minor;
}

test.describe('accessibility (axe-core, WCAG 2.1 A/AA, serious+critical)', () => {
  test('login and signup', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await scan(page, 'login');
    await page.goto('/signup');
    await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
    await scan(page, 'signup');
    // error state
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('Enter your name.')).toBeVisible();
    await scan(page, 'signup with errors');
  });

  test('dashboard, menus and dialogs', async ({ page }) => {
    await page.goto('/login');
    await apiSignup(page, 'A11y User');
    await apiCreateFile(page, 'Accessible file');
    await page.goto('/drafts');
    await expect(page.locator('[data-file-card]')).toHaveCount(1);
    await scan(page, 'dashboard (grid)');
    await page.getByRole('button', { name: 'List view' }).click();
    await scan(page, 'dashboard (list)');
    await page.getByRole('button', { name: 'Actions for Accessible file' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await scan(page, 'file menu');
    await page.getByRole('menuitem', { name: /Move to project/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan(page, 'move dialog');
    await page.keyboard.press('Escape');
    await page.goto('/trash');
    await scan(page, 'trash (empty)');
    await page.goto('/settings');
    await scan(page, 'settings');
  });

  test('editor, panels and dialogs', async ({ page }) => {
    await page.goto('/login');
    await apiSignup(page, 'A11y Editor');
    await openEditor(page, (await apiCreateFile(page, 'A11y editor')).id);
    const box = await canvasBox(page);
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 420, box.y + 300]);
    await pickTool(page, 'Text');
    await page.mouse.click(box.x + 300, box.y + 360);
    await page.keyboard.type('Hello');
    await page.keyboard.press('Escape');
    expect((await summary(page)).length).toBe(2);
    await scan(page, 'editor with selection (design tab)');
    await page.getByRole('tab', { name: 'Prototype' }).click();
    await scan(page, 'prototype tab');
    await page.getByRole('tab', { name: 'Comments' }).click();
    await scan(page, 'comments tab');
    await page.getByRole('tab', { name: 'Assets' }).click();
    await scan(page, 'assets tab');
    await page.getByRole('button', { name: 'Share' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan(page, 'share dialog');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Alt+h');
    await expect(page.getByRole('dialog', { name: 'Version history' })).toBeVisible();
    await scan(page, 'version history dialog');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Main menu' }).click();
    await expect(page.getByRole('menu').first()).toBeVisible();
    await scan(page, 'main menu');
  });

  test('prototype viewer', async ({ page }) => {
    await page.goto('/login');
    await apiSignup(page, 'A11y Proto');
    const file = await apiCreateFile(page, 'A11y proto');
    await openEditor(page, file.id);
    const box = await canvasBox(page);
    await pickTool(page, 'Frame');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 500, box.y + 340]);
    await expect(page.getByText(/^Saved$/i).first()).toBeVisible({ timeout: 15_000 });
    await page.goto(`/proto/${file.id}`);
    await expect(page.getByLabel('Prototype', { exact: true })).toBeVisible();
    await scan(page, 'prototype viewer');
  });
});

test.describe('accessibility in the dark theme', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('facet.theme', 'dark'));
  });
  test('login, dashboard and editor', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await scan(page, 'login (dark)');
    await apiSignup(page, 'Dark User');
    const file = await apiCreateFile(page, 'Dark file');
    await page.goto('/drafts');
    await expect(page.locator('[data-file-card]')).toHaveCount(1);
    await scan(page, 'dashboard (dark)');
    await page.getByRole('button', { name: 'Actions for Dark file' }).click();
    await scan(page, 'file menu (dark)');
    await page.keyboard.press('Escape');
    await openEditor(page, file.id);
    const box = await canvasBox(page);
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 420, box.y + 300]);
    await scan(page, 'editor (dark)');
  });
});
