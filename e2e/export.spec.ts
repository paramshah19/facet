import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { apiCreateFile, apiSignup, canvasBox, drag, openEditor, pickTool } from './helpers';

async function exportAs(page: Page, format: 'png' | 'jpg' | 'svg' | 'pdf'): Promise<{ name: string; bytes: Buffer }> {
  await page.getByRole('combobox', { name: 'Export format' }).selectOption(format);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Export / }).click()]);
  const path = await download.path();
  return { name: download.suggestedFilename(), bytes: readFileSync(path) };
}

test.describe('export', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await apiSignup(page, 'Export User');
    await openEditor(page, (await apiCreateFile(page, 'Export file')).id);
    const box = await canvasBox(page);
    await pickTool(page, 'Rectangle');
    await drag(page, [box.x + 300, box.y + 200], [box.x + 440, box.y + 300]);
    await pickTool(page, 'Ellipse');
    await drag(page, [box.x + 500, box.y + 250], [box.x + 600, box.y + 340]);
    // deselect so the page-level export section shows
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.mouse.click(box.x + 700, box.y + 600);
    await expect(page.getByRole('button', { name: /^Export / })).toBeVisible();
  });

  test('PNG has the PNG signature and sane size', async ({ page }) => {
    const { name, bytes } = await exportAs(page, 'png');
    expect(name).toMatch(/\.png$/);
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(bytes.length).toBeGreaterThan(200);
  });

  test('JPG has the JPEG signature', async ({ page }) => {
    const { name, bytes } = await exportAs(page, 'jpg');
    expect(name).toMatch(/\.jpe?g$/);
    expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });

  test('SVG is well-formed and contains the shapes', async ({ page }) => {
    const { name, bytes } = await exportAs(page, 'svg');
    expect(name).toMatch(/\.svg$/);
    const text = bytes.toString('utf8');
    expect(text).toMatch(/<svg[\s>]/);
    expect(text).toContain('</svg>');
    expect(text).toMatch(/<rect|<path/);
    expect(text).toMatch(/<ellipse|<circle|<path/);
    expect(text).not.toMatch(/<script/i);
  });

  test('PDF has the %PDF header and EOF marker', async ({ page }) => {
    const { name, bytes } = await exportAs(page, 'pdf');
    expect(name).toMatch(/\.pdf$/);
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(bytes.subarray(-1024).toString('latin1')).toContain('%%EOF');
  });
});
