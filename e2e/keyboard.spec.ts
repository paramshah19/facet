import { expect, test } from '@playwright/test';
import { apiCreateFile, apiSignup, canvasBox, drag, nodeByName, openEditor, pickTool } from './helpers';

const inDialog = (page: import('@playwright/test').Page) =>
  page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));

test.describe('keyboard-only flows', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await apiSignup(page, 'Keys User');
  });

  test('dashboard: context-menu key, arrow navigation, Enter runs an action, Escape closes', async ({ page }) => {
    await apiCreateFile(page, 'Key file');
    await page.goto('/drafts');
    const card = page.locator('[data-file-card]', { hasText: 'Key file' });
    await card.focus();
    await page.keyboard.press('ContextMenu');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    // focus is inside the menu and arrows move between items
    await expect.poll(async () => page.evaluate(() => !!document.activeElement?.closest('[role="menu"]'))).toBe(true);
    for (let i = 0; i < 12; i++) {
      if (/Duplicate/.test((await page.evaluate(() => document.activeElement?.textContent)) ?? '')) break;
      await page.keyboard.press('ArrowDown');
    }
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-file-card]', { hasText: 'Key file (copy)' })).toBeVisible();
    await page.locator('[data-file-card]', { hasText: 'Key file (copy)' }).focus();
    await page.keyboard.press('ContextMenu');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });

  test('dashboard dialogs trap focus and Escape closes them', async ({ page }) => {
    await apiCreateFile(page, 'Dialog file');
    await page.goto('/drafts');
    await page.getByRole('button', { name: 'Actions for Dialog file' }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: /Move to project/ }).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toBeVisible();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await inDialog(page), `tab ${i}`).toBe(true);
    }
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await inDialog(page), `shift-tab ${i}`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    expect(await page.evaluate(() => !!document.activeElement && document.activeElement !== document.body)).toBe(true);
  });

  test('editor: tool shortcuts switch tools and the toolbar reflects it', async ({ page }) => {
    await openEditor(page, (await apiCreateFile(page, 'Tools file')).id);
    const pressed = async (name: string) =>
      page.getByRole('button', { name, exact: true }).first().getAttribute('aria-pressed');
    await pickTool(page, 'Frame');
    expect(await pressed('Frame')).toBe('true');
    await pickTool(page, 'Rectangle');
    expect(await pressed('Rectangle')).toBe('true');
    expect(await pressed('Frame')).toBe('false');
    await pickTool(page, 'Text');
    expect(await pressed('Text')).toBe('true');
    await pickTool(page, 'Hand');
    expect(await pressed('Hand')).toBe('true');
    await pickTool(page, 'Move');
    expect(await pressed('Move')).toBe('true');
    // toolbar buttons are activated with the keyboard
    await page.getByRole('button', { name: 'Text', exact: true }).focus();
    await page.keyboard.press('Enter');
    expect(await pressed('Text')).toBe('true');
    // the tool drop-down opens from the keyboard
    await page.getByRole('button', { name: /More Rectangle tools/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitemradio', { name: /Ellipse/ })).toBeVisible();
    await page.getByRole('menuitemradio', { name: /Ellipse/ }).click();
    expect(await pressed('Ellipse')).toBe('true');
  });

  test('editor: properties inputs take typed values, expressions and arrow keys', async ({ page }) => {
    await openEditor(page, (await apiCreateFile(page, 'Props file')).id);
    const box = await canvasBox(page);
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 420, box.y + 300]);
    const w = page.getByRole('textbox', { name: 'Width' });
    await w.focus();
    await page.keyboard.type('200/2');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await nodeByName(page, 'Rectangle')).width).toBe(100);
    await w.focus();
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => (await nodeByName(page, 'Rectangle')).width).toBe(101);
    await page.keyboard.press('Shift+ArrowUp');
    await expect.poll(async () => (await nodeByName(page, 'Rectangle')).width).toBe(111);
    // Escape cancels an edit
    await page.keyboard.type('999');
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await nodeByName(page, 'Rectangle')).width).toBe(111);
    // typing in a panel field does not trigger tool shortcuts
    await page.getByRole('textbox', { name: 'X position' }).focus();
    await page.keyboard.type('r');
    await page.keyboard.press('Escape');
    expect(await page.getByRole('button', { name: 'Move', exact: true }).first().getAttribute('aria-pressed')).toBe('true');
  });

  test('editor dialogs (share) trap focus, close on Escape and return focus', async ({ page }) => {
    await openEditor(page, (await apiCreateFile(page, 'Dialogs file')).id);
    const share = page.getByRole('button', { name: 'Share' });
    await share.focus();
    await page.keyboard.press('Enter');
    const dlg = page.getByRole('dialog');
    await expect(dlg).toBeVisible();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab');
      expect(await inDialog(page), `tab ${i}`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    await expect(share).toBeFocused();
  });
});
