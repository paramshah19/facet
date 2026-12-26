// Dark shape picker shown where a connector was dropped on empty canvas (store.shapePicker).
import { useEffect, useRef, useState } from 'react';
import type { BoardShapeType } from '@facet/shared';
import { boardState, loadCreateConnectedShape, setShapePicker, useBoardExtras } from './engineBridge';
import { SHAPE_LABELS, ShapeGlyph } from './icons';

/** The 8 shapes FigJam offers here, in its order. */
export const PICKER_SHAPES: BoardShapeType[] = ['square', 'ellipse', 'diamond', 'triangle', 'triangle-down', 'rounded', 'trapezoid', 'parallelogram'];

export function ShapePicker() {
  const picker = useBoardExtras((s) => s.shapePicker);
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<BoardShapeType | null>(null);

  useEffect(() => {
    if (!picker) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setShapePicker(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShapePicker(null);
      }
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [picker]);

  if (!picker) return null;
  const pick = async (type: BoardShapeType) => {
    const id = picker.connectorId;
    setShapePicker(null);
    const create = await loadCreateConnectedShape();
    if (create) create(id, type);
    else console.warn('createConnectedShape is not exported by the board engine yet');
  };
  const last = boardState().boardShapeType ?? 'square';
  const left = Math.max(8, Math.min(picker.clientX ?? picker.x, window.innerWidth - 160 - 8));
  const top = Math.max(8, Math.min(picker.clientY ?? picker.y, window.innerHeight - 140 - 8));
  return (
    <div ref={ref} className="jam-picker" style={{ left, top }} role="dialog" aria-label="Pick a shape">
      <div className="jam-picker-grid">
        {PICKER_SHAPES.map((t) => (
          <button key={t} type="button" className="jam-picker-btn" aria-label={SHAPE_LABELS[t]} onMouseEnter={() => setHover(t)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(t)} onBlur={() => setHover(null)} onClick={() => void pick(t)}>
            <ShapeGlyph type={t} size={20} />
          </button>
        ))}
      </div>
      {hover && (
        <div className="jam-picker-tip" role="status">
          {SHAPE_LABELS[hover].replace(' (right)', '')}
        </div>
      )}
      <button type="button" className="jam-picker-another" aria-label="Add another" onClick={() => void pick(last)}>
        <ShapeGlyph type={last} size={18} />
        <span>Add another</span>
      </button>
    </div>
  );
}
