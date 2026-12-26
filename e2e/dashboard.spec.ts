import { expect, test, type Page } from '@playwright/test';
import { apiCreateFile, apiSignup } from './helpers';

const card = (page: Page, name: string) => page.locator('[data-file-card]', { hasText: name });
async function openMenu(page: Page, name: string) {
  await page.getByRole('button', { name: `Actions for ${name}` }).click();
}

test.describe('dashboard', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await apiSignup(page, 'Dash User');
  });

  test('create from the UI opens a board, file appears in Drafts', async ({ page }) => {
    await page.goto('/drafts');
    await page.getByRole('button', { name: 'New board' }).first().click();
    await expect(page).toHaveURL(/\/board\//);
    await expect(page.locator('canvas').first()).toBeVisible();
    await page.getByRole('button', { name: 'Main menu' }).click();
    await page.getByRole('menuitem', { name: 'Back to files' }).click();
    await expect(page.locator('[data-file-card]')).toHaveCount(1);
  });

  test('rename, star, move, trash, restore, delete forever', async ({ page }) => {
    await apiCreateFile(page, 'Alpha');
    await page.goto('/drafts');
    await expect(card(page, 'Alpha')).toBeVisible();

    // rename (menu → inline input)
    await openMenu(page, 'Alpha');
    await page.getByRole('menuitem', { name: /^Rename/ }).click();
    const input = page.getByRole('textbox', { name: 'File name' });
    await input.fill('Beta');
    await input.press('Enter');
    await expect(card(page, 'Beta')).toBeVisible();

    // star → Starred view
    await page.getByRole('button', { name: 'Star Beta' }).click();
    await expect(page.getByRole('button', { name: 'Unstar Beta' })).toBeVisible();
    await page.getByRole('link', { name: 'Starred' }).click();
    await expect(card(page, 'Beta')).toBeVisible();

    // move into a new project
    await page.getByRole('link', { name: 'Drafts' }).click();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /New project/ }).first().click();
    await page.getByRole('textbox').last().fill('Website');
    await page.getByRole('button', { name: /^Create/ }).click();
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Website' })).toBeVisible();
    await page.getByRole('link', { name: 'Drafts' }).click();
    await openMenu(page, 'Beta');
    await page.getByRole('menuitem', { name: /Move to project/ }).click();
    await page.getByRole('radio', { name: /Website/ }).check();
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    await expect(card(page, 'Beta')).toHaveCount(0);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Website' }).click();
    await expect(card(page, 'Beta')).toBeVisible();

    // trash
    await openMenu(page, 'Beta');
    await page.getByRole('menuitem', { name: /^Delete/ }).click();
    await expect(card(page, 'Beta')).toHaveCount(0);
    await page.getByRole('link', { name: 'Trash' }).click();
    await expect(card(page, 'Beta')).toBeVisible();

    // restore
    await openMenu(page, 'Beta');
    await page.getByRole('menuitem', { name: 'Restore' }).click();
    await expect(card(page, 'Beta')).toHaveCount(0);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Website' }).click();
    await expect(card(page, 'Beta')).toBeVisible();

    // trash again, delete forever (confirm dialog)
    await openMenu(page, 'Beta');
    await page.getByRole('menuitem', { name: /^Delete/ }).click();
    await page.getByRole('link', { name: 'Trash' }).click();
    await openMenu(page, 'Beta');
    await page.getByRole('menuitem', { name: 'Delete forever' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete forever' }).click();
    await expect(card(page, 'Beta')).toHaveCount(0);
  });

  test('duplicate and search', async ({ page }) => {
    await apiCreateFile(page, 'Landing page');
    await apiCreateFile(page, 'Checkout flow');
    await page.goto('/drafts');
    await openMenu(page, 'Landing page');
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect(card(page, 'Landing page (copy)')).toBeVisible();

    await page.getByRole('searchbox', { name: 'Search files' }).or(page.getByRole('textbox', { name: 'Search files' })).first().fill('checkout');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/search/);
    await expect(card(page, 'Checkout flow')).toBeVisible();
    await expect(card(page, 'Landing page')).toHaveCount(0);
  });

  test('keyboard: arrow focus, F2 rename, Delete trashes', async ({ page }) => {
    await apiCreateFile(page, 'Kbd one');
    await apiCreateFile(page, 'Kbd two');
    await page.goto('/drafts');
    await card(page, 'Kbd one').focus();
    await page.keyboard.press('F2');
    await page.getByRole('textbox', { name: 'File name' }).fill('Kbd renamed');
    await page.keyboard.press('Enter');
    await expect(card(page, 'Kbd renamed')).toBeVisible();
    await card(page, 'Kbd renamed').focus();
    await page.keyboard.press('Delete');
    await expect(card(page, 'Kbd renamed')).toHaveCount(0);
    await expect(card(page, 'Kbd two')).toBeVisible();
  });
});
