import { describe, expect, it } from 'vitest';
import { FacetDoc, solid } from '@facet/shared';
import {
  ALL_SWATCHES,
  PALETTE,
  STICKY_COLORS,
  colorName,
  dashFor,
  firstSolid,
  isBulleted,
  nearestSwatch,
  normalizeHex,
  normalizeLink,
  sizeLabel,
  strokeStyleOf,
  toScreenRect,
  toggleBullets,
  toolbarKindOf,
  toolbarPosition,
  withColor,
  worldBounds,
  zoomLabel,
} from './logic';

describe('toolbarPosition', () => {
  const vp = { width: 1200, height: 800 };
  const tb = { width: 400, height: 32 };
  it('centres 32px above the selection', () => {
    const p = toolbarPosition({ x: 500, y: 300, width: 200, height: 100 }, tb, vp);
    expect(p).toEqual({ left: 600 - 200, top: 300 - 32 - 32, placement: 'above' });
  });
  it('flips below when there is no room above', () => {
    const p = toolbarPosition({ x: 500, y: 60, width: 200, height: 100 }, tb, vp);
    expect(p.placement).toBe('below');
    expect(p.top).toBe(60 + 100 + 32);
  });
  it('clamps horizontally into the viewport', () => {
    expect(toolbarPosition({ x: 0, y: 300, width: 40, height: 40 }, tb, vp).left).toBe(8);
    expect(toolbarPosition({ x: 1190, y: 300, width: 40, height: 40 }, tb, vp).left).toBe(1200 - 400 - 8);
  });
  it('keeps the toolbar above the bottom bar when the selection is low', () => {
    const p = toolbarPosition({ x: 500, y: 20, width: 200, height: 900 }, tb, vp);
    expect(p.top + tb.height).toBeLessThanOrEqual(800 - 72);
  });
  it('follows pan and zoom through toScreenRect', () => {
    const r = toScreenRect({ x: 100, y: 50, width: 20, height: 10 }, { x: 30, y: -10, zoom: 2 });
    expect(r).toEqual({ x: 230, y: 90, width: 40, height: 20 });
  });
});

describe('worldBounds', () => {
  it('unions nested nodes in page space', () => {
    const doc = FacetDoc.create();
    const page = doc.getPages()[0].id;
    const a = doc.createNode({ type: 'section', parentId: page, x: 100, y: 100, width: 300, height: 200 });
    const b = doc.createNode({ type: 'shape', parentId: a, x: 10, y: 20, width: 50, height: 40 });
    const c = doc.createNode({ type: 'sticky', parentId: page, x: 500, y: 0, width: 100, height: 100 });
    expect(worldBounds(doc, [b])).toEqual({ x: 110, y: 120, width: 50, height: 40 });
    expect(worldBounds(doc, [a, c])).toEqual({ x: 100, y: 0, width: 500, height: 300 });
    expect(worldBounds(doc, [])).toBeNull();
  });
});

describe('toolbarKindOf', () => {
  it('maps selections to toolbar variants', () => {
    expect(toolbarKindOf([])).toBeNull();
    expect(toolbarKindOf([{ type: 'shape' }])).toBe('shape');
    expect(toolbarKindOf([{ type: 'sticky' }])).toBe('sticky');
    expect(toolbarKindOf([{ type: 'connector' }])).toBe('connector');
    expect(toolbarKindOf([{ type: 'section' }])).toBe('section');
    expect(toolbarKindOf([{ type: 'text' }])).toBe('text');
    expect(toolbarKindOf([{ type: 'shape' }, { type: 'sticky' }])).toBe('multi');
    expect(toolbarKindOf([{ type: 'rectangle' }])).toBe('other');
  });
});

describe('palette mapping', () => {
  it('has unique swatches in each list', () => {
    const hexes = PALETTE.flat().map((s) => s.hex);
    expect(new Set(hexes).size).toBe(hexes.length);
    expect(STICKY_COLORS[0].hex).toBe('#ffe299');
  });
  it('normalizes hex', () => {
    expect(normalizeHex(' #ABC ')).toBe('#aabbcc');
    expect(normalizeHex('#FFE299')).toBe('#ffe299');
  });
  it('finds exact and nearest swatches', () => {
    expect(nearestSwatch('#FFE299')).toMatchObject({ exact: true, swatch: { name: 'Yellow' } });
    const near = nearestSwatch('#0d98fe', ALL_SWATCHES);
    expect(near.exact).toBe(false);
    expect(near.swatch.name).toBe('Blue');
    expect(colorName('#0d98fe')).toBe('Blue (custom)');
    expect(colorName('#9747ff')).toBe('Violet');
  });
  it('reads and replaces the first solid paint', () => {
    const paints = [solid('#ffffff'), solid('#000000')];
    expect(firstSolid(paints)).toBe('#ffffff');
    expect(firstSolid([])).toBeNull();
    const next = withColor(paints, '#F24822');
    expect(firstSolid(next)).toBe('#f24822');
    expect(next).toHaveLength(2);
    expect(paints[0]).toMatchObject({ color: '#ffffff' }); // input untouched
    expect(firstSolid(withColor([], '#14ae5c'))).toBe('#14ae5c');
  });
});

describe('sizes and strokes', () => {
  it('labels font sizes', () => {
    expect(sizeLabel(16)).toBe('Small');
    expect(sizeLabel(24)).toBe('Medium');
    expect(sizeLabel(36)).toBe('Large');
    expect(sizeLabel(56)).toBe('Extra large');
    expect(sizeLabel(19)).toBe('19 px');
    expect(sizeLabel(undefined)).toBe('Small');
  });
  it('classifies stroke styles', () => {
    expect(strokeStyleOf({ strokes: [], strokeDash: [] })).toBe('none');
    expect(strokeStyleOf({ strokes: [solid('#000')], strokeDash: [] })).toBe('solid');
    expect(strokeStyleOf({ strokes: [solid('#000')], strokeDash: [9, 6] })).toBe('dashed');
    expect(dashFor(3)).toEqual([9, 6]);
  });
});

describe('text helpers', () => {
  it('toggles bullets on every line', () => {
    expect(toggleBullets('a\nb')).toBe('• a\n• b');
    expect(isBulleted('• a\n• b')).toBe(true);
    expect(toggleBullets('• a\n• b')).toBe('a\nb');
    expect(toggleBullets('')).toBe('• ');
    expect(toggleBullets('• a\nb')).toBe('• a\n• b');
    expect(toggleBullets('a\n\nb')).toBe('• a\n\n• b');
  });
  it('validates links', () => {
    expect(normalizeLink('example.com')).toBe('https://example.com/');
    expect(normalizeLink('http://a.b/c')).toBe('http://a.b/c');
    expect(normalizeLink('javascript:alert(1)')).toBeNull();
    expect(normalizeLink('   ')).toBeNull();
    expect(normalizeLink('mailto:a@b.co')).toBe('mailto:a@b.co');
  });
  it('formats zoom', () => {
    expect(zoomLabel(1)).toBe('100%');
    expect(zoomLabel(0.5)).toBe('50%');
    expect(zoomLabel(0.0525)).toBe('5.3%');
  });
});
