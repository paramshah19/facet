import { describe, expect, it } from 'vitest';
import { rulerStep, rulerTicks } from './Rulers';

describe('rulers', () => {
  it('picks a step with at least 60px spacing', () => {
    expect(rulerStep(1)).toBe(100);
    expect(rulerStep(10)).toBe(10);
    expect(rulerStep(0.1)).toBe(1000);
    expect(rulerStep(4)).toBe(20);
  });

  it('places ticks by the viewport mapping, majors on the step', () => {
    // zoom 1, page origin at screen x=100
    const ticks = rulerTicks(100, 1, 400);
    const zero = ticks.find((t) => t.value === 0)!;
    expect(zero.pos).toBe(100);
    expect(zero.major).toBe(true);
    expect(ticks.find((t) => t.value === 100)!.pos).toBe(200);
    expect(ticks.find((t) => t.value === 20)!.major).toBe(false);
    // covers negative page coordinates and the whole length
    expect(ticks[0].pos).toBeLessThanOrEqual(0);
    expect(ticks[ticks.length - 1].pos).toBeGreaterThanOrEqual(399);
  });

  it('is empty for a degenerate viewport', () => {
    expect(rulerTicks(0, 0, 100)).toEqual([]);
    expect(rulerTicks(0, 1, 0)).toEqual([]);
  });
});
