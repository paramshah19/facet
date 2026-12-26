import { expect, test } from '@playwright/test';
import { apiCreateFile, apiSignup, canvasBox, drag, openEditor, pickTool, summary } from './helpers';

test('prototype: interaction navigates in the viewer, Back returns', async ({ page, context }) => {
  await page.goto('/login');
  await apiSignup(page, 'Proto User');
  const file = await apiCreateFile(page, 'Proto file');
  await openEditor(page, file.id);
  const box = await canvasBox(page);

  // two frames; a hotspot rectangle that nearly fills the first one
  await pickTool(page, 'Frame');
  await drag(page, [box.x + 260, box.y + 150], [box.x + 460, box.y + 330]);
  await pickTool(page, 'Frame');
  await drag(page, [box.x + 560, box.y + 150], [box.x + 760, box.y + 330]);
  await pickTool(page, 'Rectangle');
  await drag(page, [box.x + 270, box.y + 160], [box.x + 450, box.y + 320]);
  const nodes = await summary(page);
  const frames = nodes.filter((n) => n.type === 'frame');
  expect(frames).toHaveLength(2);
  const [frameA, frameB] = frames;
  const rect = nodes.find((n) => n.type === 'rectangle')!;
  expect(rect.parent).toBe(frameA.name);

  // add the interaction in the Prototype tab
  await page.getByRole('tab', { name: 'Prototype' }).click();
  await page.getByRole('button', { name: '+ Add interaction' }).click();
  const card = page.getByTestId('interaction-card');
  await card.getByLabel('Destination').selectOption({ label: frameB.name });
  await expect.poll(async () =>
    page.evaluate((id) => (window as any).__facet.store.getState().doc.getNode(id).interactions?.[0]?.destinationId, rect.id),
  ).toBe(frameB.id);

  // wait until saved so the viewer (separate page) loads the interaction
  await expect(page.getByText(/^Saved$/i).first()).toBeVisible({ timeout: 15_000 });

  const viewer = await context.newPage();
  await viewer.goto(`/proto/${file.id}?frame=${frameA.id}`);
  const canvas = viewer.getByLabel('Prototype', { exact: true });
  await expect(canvas).toBeVisible();
  const picker = viewer.getByLabel('Frame', { exact: true });
  await expect(picker).toHaveValue(frameA.id);
  const cb = (await canvas.boundingBox())!;
  await viewer.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await expect(picker).toHaveValue(frameB.id);
  // Back returns
  await viewer.getByRole('button', { name: /^Back/ }).click();
  await expect(picker).toHaveValue(frameA.id);
});
