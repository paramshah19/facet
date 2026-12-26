import { expect, test } from '@playwright/test';
import { apiCreateFile, apiSignup, canvasBox, drag, openEditor, pickTool, summary } from './helpers';

test('version history: save a named version, edit, restore', async ({ page }) => {
  await page.goto('/login');
  await apiSignup(page, 'History User');
  await openEditor(page, (await apiCreateFile(page, 'History file')).id);
  const box = await canvasBox(page);

  await pickTool(page, 'Rectangle');
  await drag(page, [box.x + 300, box.y + 200], [box.x + 400, box.y + 280]);
  expect(await summary(page)).toHaveLength(1);

  // save a named version
  await page.keyboard.press('Control+Alt+h');
  const dlg = page.getByRole('dialog', { name: 'Version history' });
  await expect(dlg).toBeVisible();
  await dlg.getByLabel('Version name').fill('Milestone one');
  await dlg.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dlg.getByRole('list', { name: 'Versions' }).getByText('Milestone one')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();

  // edit: add an ellipse
  await pickTool(page, 'Ellipse');
  await drag(page, [box.x + 500, box.y + 300], [box.x + 600, box.y + 380]);
  await expect.poll(async () => (await summary(page)).length).toBe(2);

  // restore the named version: the ellipse goes away
  await page.keyboard.press('Control+Alt+h');
  await dlg.getByRole('button', { name: /Milestone one/ }).click();
  await dlg.getByRole('button', { name: /Restore this version/ }).click();
  await dlg.getByRole('button', { name: 'Restore', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await summary(page)).map((n) => n.type), { timeout: 15_000 }).toEqual(['rectangle']);

  // and a "Before restore" version was kept
  await page.keyboard.press('Control+Alt+h');
  await expect(dlg.getByRole('list', { name: 'Versions' }).getByText(/Before restore/i)).toBeVisible();
});
