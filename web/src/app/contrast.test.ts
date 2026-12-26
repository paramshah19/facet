import { describe, expect, it } from 'vitest';
import { badgeColors, contrastRatio, readableTextOn } from './contrast';

describe('contrast helpers', () => {
  it('computes WCAG ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#7c6cff', '#ffffff')).toBeCloseTo(3.86, 1);
  });
  it('chooses text with at least 4.5:1 on every avatar/presence color we ship', () => {
    const colors = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#3e63dd', '#8e4ec6', '#d6409f', '#c28500', '#2fa37a'];
    for (const bg of colors) {
      const b = badgeColors(bg);
      expect(contrastRatio(b.color, b.background), bg).toBeGreaterThanOrEqual(4.5);
    }
    // colors that already work are left alone
    expect(badgeColors('#ffc53d')).toEqual({ background: '#ffc53d', color: '#1b1a2e' });
    expect(badgeColors('#3e63dd')).toEqual({ background: '#3e63dd', color: '#ffffff' });
  });
  it('falls back to white for non-hex input', () => {
    expect(readableTextOn('red')).toBe('#ffffff');
  });
});
