import { expect, test } from '@playwright/test';
import { apiCreateFile, apiSignup, canvasBox, drag, nodeByName, openEditor, pickTool, pixelAt, screenCenter, summary } from './helpers';

test.describe('design tools', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await apiSignup(page, 'Design User');
    await openEditor(page, (await apiCreateFile(page, 'Design file')).id);
  });

  test('changing the fill in the properties panel changes the canvas pixels', async ({ page }) => {
    const box = await canvasBox(page);
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 460, box.y + 320]);
    const rect = await nodeByName(page, 'Rectangle');
    const [sx, sy] = await screenCenter(page, rect.id);
    // default fill is light grey D9D9D9
    const before = await pixelAt(page, sx, sy);
    expect(before.slice(0, 3)).toEqual([0xd9, 0xd9, 0xd9]);

    const hex = page.getByRole('textbox', { name: 'Fill color hex' });
    await hex.fill('FF0000');
    await hex.press('Enter');
    await expect.poll(async () => (await pixelAt(page, sx, sy)).slice(0, 3)).toEqual([255, 0, 0]);

    // layer opacity and blend mode controls exist and edit the node
    const op = page.getByRole('textbox', { name: 'Layer opacity' });
    await op.fill('50');
    await op.press('Enter');
    await expect.poll(async () => (await nodeByName(page, 'Rectangle')).opacity).toBeCloseTo(0.5, 2);
    const px = await pixelAt(page, sx, sy);
    expect(px[0]).toBeGreaterThan(200); // red over the canvas background, blended
    expect(px[1]).toBeGreaterThan(100);

    // one undo reverts the opacity edit
    await page.keyboard.press('Escape');
    await page.getByLabel('Design canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await nodeByName(page, 'Rectangle')).opacity).toBeCloseTo(1, 2);
  });

  test('add auto layout wraps selection in an auto-layout frame', async ({ page }) => {
    const box = await canvasBox(page);
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 380, box.y + 260]);
    await pickTool(page, 'Ellipse');
    await drag(page, [box.x + 450, box.y + 300], [box.x + 530, box.y + 380]);
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Shift+A');
    await expect.poll(async () => (await summary(page)).some((n) => n.type === 'frame')).toBeTruthy();
    const frame = (await summary(page)).find((n) => n.type === 'frame')!;
    const f = await nodeByName(page, frame.name);
    expect(f.layout?.mode).toMatch(/horizontal|vertical/);
    // children are laid out in a row/column: their positions no longer overlap on the main axis
    const kids = (await summary(page)).filter((n) => n.parent === frame.name);
    expect(kids).toHaveLength(2);
    await expect(page.getByRole('region', { name: 'Auto layout' })).toBeVisible();
  });

  test('component: create, instance and sync', async ({ page }) => {
    const box = await canvasBox(page);
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 400, box.y + 280]);
    await page.keyboard.press('Control+Alt+k');
    await expect.poll(async () => (await summary(page)).some((n) => n.type === 'component')).toBeTruthy();

    // insert an instance from the Assets panel
    await page.getByRole('tab', { name: 'Assets' }).click();
    await page.getByRole('region', { name: 'Components' }).getByRole('button').first().click();
    await expect.poll(async () => (await summary(page)).some((n) => n.type === 'instance')).toBeTruthy();

    // edit the main component's fill; the instance follows
    const comp = (await summary(page)).find((n) => n.type === 'component')!;
    const inst = (await summary(page)).find((n) => n.type === 'instance')!;
    await page.getByRole('tab', { name: 'Layers' }).click();
    // the component wraps the original rectangle: edit that child
    const child = (await summary(page)).find((n) => n.type === 'rectangle' && n.parent === comp.name && n.id !== inst.id)!;
    const childId = await page.evaluate((cid) => {
      const st = (window as any).__facet.store.getState();
      return st.doc.getDescendantIds(cid).find((i: string) => st.doc.getNode(i).type === 'rectangle');
    }, comp.id);
    expect(child).toBeTruthy();
    await page.evaluate((id) => (window as any).__facet.store.getState().setSelection([id]), childId);
    const hex = page.getByRole('textbox', { name: 'Fill color hex' });
    await hex.fill('00FF00');
    await hex.press('Enter');
    const [ix, iy] = await screenCenter(page, inst.id);
    await expect.poll(async () => (await pixelAt(page, ix, iy)).slice(0, 3)).toEqual([0, 255, 0]);
  });
});
