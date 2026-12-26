// Simple rulers along the top and left edge of the canvas (View → Rulers, Shift+R). Ticks are in page units
// and follow the viewport (`screen = page * zoom + offset`).
import { useEditor } from '../state/store';
import './Rulers.css';

export const RULER_SIZE = 20;
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];

/** Smallest "nice" step (page units) whose screen spacing is at least `minPx`. */
export function rulerStep(zoom: number, minPx = 60): number {
  for (const s of STEPS) if (s * zoom >= minPx) return s;
  return STEPS[STEPS.length - 1];
}

export interface Tick {
  /** Page coordinate. */
  value: number;
  /** Screen coordinate along the ruler. */
  pos: number;
  major: boolean;
}

/** Ticks visible between screen positions 0..length for an axis offset and zoom. */
export function rulerTicks(offset: number, zoom: number, length: number): Tick[] {
  if (!(zoom > 0) || !(length > 0)) return [];
  const step = rulerStep(zoom);
  const minor = step / 5;
  const from = Math.floor(-offset / zoom / minor) * minor;
  const to = (length - offset) / zoom;
  const ticks: Tick[] = [];
  for (let i = 0; from + i * minor <= to && i < 4000; i++) {
    const value = Math.round((from + i * minor) * 1000) / 1000;
    ticks.push({ value, pos: value * zoom + offset, major: Math.abs(value / step - Math.round(value / step)) < 1e-6 });
  }
  return ticks;
}

export function Rulers() {
  const viewport = useEditor((s) => s.viewport);
  const { width, height } = useEditor((s) => s.canvasSize);
  const top = rulerTicks(viewport.x, viewport.zoom, width);
  const left = rulerTicks(viewport.y, viewport.zoom, height);
  return (
    <div className="ed-rulers" aria-hidden="true" data-testid="rulers">
      <svg className="ed-ruler ed-ruler-h" width={width} height={RULER_SIZE}>
        {top.map((t) => (
          <g key={t.value}>
            <line x1={t.pos} x2={t.pos} y1={t.major ? 4 : 14} y2={RULER_SIZE} />
            {t.major && (
              <text x={t.pos + 3} y={11}>
                {t.value}
              </text>
            )}
          </g>
        ))}
      </svg>
      <svg className="ed-ruler ed-ruler-v" width={RULER_SIZE} height={height}>
        {left.map((t) => (
          <g key={t.value}>
            <line y1={t.pos} y2={t.pos} x1={t.major ? 4 : 14} x2={RULER_SIZE} />
            {t.major && (
              <text transform={`translate(11 ${t.pos - 3}) rotate(-90)`} textAnchor="start">
                {t.value}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="ed-ruler-corner" />
    </div>
  );
}
