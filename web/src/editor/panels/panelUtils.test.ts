import { describe, expect, it } from 'vitest';
import { evaluateExpression } from './expr';
import { hexToHsv, hexToRgb, hslToRgb, hsvToHex, parseHex, rgbToHex, rgbToHsl } from './color';

describe('evaluateExpression', () => {
  it.each([
    ['100/2', 0, 50],
    ['10 + 5 * 2', 0, 20],
    ['(10+5)*2', 0, 30],
    ['-5', 100, -5],
    ['+10', 100, 110],
    ['*2', 30, 60],
    ['/4', 100, 25],
    ['12px', 0, 12],
    ['45°', 0, 45],
    ['50%', 0, 50],
    ['1,5', 0, 1.5],
  ])('%s (current %d) = %d', (input, cur, want) => {
    expect(evaluateExpression(input, cur)).toBeCloseTo(want);
  });

  it.each(['', 'abc', '1/0', '2*', '(1', 'alert(1)'])('rejects %s', (input) => {
    expect(evaluateExpression(input, 10)).toBeNull();
  });
});

describe('color', () => {
  it('parses hex forms', () => {
    expect(parseHex('#ABC')).toEqual({ hex: '#aabbcc', alpha: null });
    expect(parseHex('ff0000')).toEqual({ hex: '#ff0000', alpha: null });
    expect(parseHex('#00ff0080')!.alpha).toBeCloseTo(0.502, 2);
    expect(parseHex('a')).toEqual({ hex: '#aaaaaa', alpha: null });
    expect(parseHex('xyz')).toBeNull();
  });

  it('round-trips hex ↔ hsv ↔ hsl', () => {
    for (const hex of ['#ff0000', '#00ff00', '#0000ff', '#7c6cff', '#123456', '#ffffff', '#000000']) {
      expect(hsvToHex(hexToHsv(hex))).toBe(hex);
      expect(rgbToHex(hslToRgb(rgbToHsl(hexToRgb(hex))))).toBe(hex);
    }
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
    expect(rgbToHsl(hexToRgb('#808080')).s).toBe(0);
  });
});
