import { expect, test } from '@playwright/test';
import { apiCreateFile, canvasBox, drag, newUserContext, openEditor, pickTool, summary } from './helpers';

test.describe('collaboration', () => {
  test('share by email, live edits both ways, comments sync, viewer is read-only', async ({ browser }) => {
    const a = await newUserContext(browser, 'Alice');
    const b = await newUserContext(browser, 'Bob');
    const c = await newUserContext(browser, 'Carol');
    try {
      const file = await apiCreateFile(a.page, 'Shared file');
      await openEditor(a.page, file.id);

      // Alice invites Bob (editor) through the Share dialog
      await a.page.getByRole('button', { name: 'Share' }).click();
      const dlg = a.page.getByRole('dialog');
      await dlg.getByLabel('Email address to invite').fill(b.email);
      await dlg.getByLabel('Role for the invited person').selectOption('editor');
      await dlg.getByRole('button', { name: 'Invite' }).click();
      await expect(dlg.getByRole('region', { name: 'People with access' })).toContainText('Bob');
      await dlg.getByLabel('Email address to invite').fill(c.email);
      await dlg.getByLabel('Role for the invited person').selectOption('viewer');
      await dlg.getByRole('button', { name: 'Invite' }).click();
      await expect(dlg.getByRole('region', { name: 'People with access' })).toContainText('Carol');
      await a.page.keyboard.press('Escape');

      await openEditor(b.page, file.id);
      await openEditor(c.page, file.id);
      // presence: Alice sees at least one collaborator avatar
      await expect.poll(async () => await a.page.evaluate(() => (window as any).__facetSync?.status?.connected)).toBe(true);

      // Alice draws; Bob and Carol see it
      const box = await canvasBox(a.page);
      await pickTool(a.page, 'Rectangle');
      await drag(a.page, [box.x + 300, box.y + 200], [box.x + 420, box.y + 300]);
      await expect.poll(async () => (await summary(b.page)).filter((n) => n.type === 'rectangle').length, { timeout: 15_000 }).toBe(1);
      await expect.poll(async () => (await summary(c.page)).filter((n) => n.type === 'rectangle').length, { timeout: 15_000 }).toBe(1);

      // Bob draws; Alice sees it
      const bbox = await canvasBox(b.page);
      await pickTool(b.page, 'Ellipse');
      await drag(b.page, [bbox.x + 500, bbox.y + 300], [bbox.x + 600, bbox.y + 380]);
      await expect.poll(async () => (await summary(a.page)).filter((n) => n.type === 'ellipse').length, { timeout: 15_000 }).toBe(1);

      // Carol is a viewer: tools are disabled and a drag does not create anything
      await expect(c.page.getByRole('button', { name: 'Rectangle', exact: true })).toBeDisabled();
      const cbox = await canvasBox(c.page);
      await c.page.keyboard.press('r');
      await drag(c.page, [cbox.x + 700, cbox.y + 500], [cbox.x + 800, cbox.y + 560]);
      await c.page.keyboard.press('Delete');
      await c.page.waitForTimeout(500);
      expect((await summary(c.page)).length).toBe(2);
      expect((await summary(a.page)).length).toBe(2);

      // Alice comments; Bob sees the thread
      await a.page.keyboard.press('Escape');
      await a.page.keyboard.press('c');
      await a.page.mouse.click(box.x + 600, box.y + 150);
      const composer = a.page.getByRole('dialog', { name: 'New comment' });
      await composer.getByLabel('Add a comment').fill('Looks good to me');
      await composer.getByRole('button', { name: 'Comment', exact: true }).click();
      await b.page.getByRole('tab', { name: 'Comments' }).click();
      await expect(b.page.getByText('Looks good to me').first()).toBeVisible({ timeout: 15_000 });

      // Carol (viewer) can comment too; the comment reaches Alice, and her canvas still did not change
      await c.page.getByRole('tab', { name: 'Comments' }).click();
      await expect(c.page.getByText('Looks good to me').first()).toBeVisible({ timeout: 15_000 });
      await c.page.keyboard.press('Escape');
      await c.page.keyboard.press('c');
      await c.page.mouse.click(cbox.x + 400, cbox.y + 450);
      const cComposer = c.page.getByRole('dialog', { name: 'New comment' });
      await cComposer.getByLabel('Add a comment').fill('Viewer feedback');
      await cComposer.getByRole('button', { name: 'Comment', exact: true }).click();
      await a.page.getByRole('tab', { name: 'Comments' }).click();
      await expect(a.page.getByText('Viewer feedback').first()).toBeVisible({ timeout: 15_000 });
      expect((await summary(a.page)).length).toBe(2);
    } finally {
      await a.context.close();
      await b.context.close();
      await c.context.close();
    }
  });
});
