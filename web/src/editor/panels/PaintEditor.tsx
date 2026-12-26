// Editor for one paint: type switch, gradient stop bar + angle, color picker, image upload.
import { useRef, useState } from 'react';
import type { Asset, ColorStop, FacetDoc, GradientPaint, ImagePaint, Paint, SharedStyle } from '@facet/shared';
import { api } from '../../app/api';
import { useEditor } from '../state/store';
import { assetUrl } from '../engine/images';
import { ColorPicker, type ColorPhase } from './ColorPicker';
import { NumberField, Select } from './controls';
import { IcImage } from './icons';
import { hexToRgb, rgbToHex } from './color';

export type PaintType = Paint['type'];

export const PAINT_TYPES: { value: PaintType; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'linear', label: 'Linear' },
  { value: 'radial', label: 'Radial' },
  { value: 'angular', label: 'Angular' },
  { value: 'image', label: 'Image' },
];

/** Converts a paint to another type, keeping its colors where it makes sense. */
export function convertPaint(p: Paint, type: PaintType): Paint {
  if (p.type === type) return p;
  const base = { opacity: p.opacity, visible: p.visible };
  const mainColor = p.type === 'solid' ? p.color : p.type === 'image' ? '#d9d9d9' : (p.stops[0]?.color ?? '#000000');
  if (type === 'solid') return { type: 'solid', color: mainColor, ...base };
  if (type === 'image') return { type: 'image', assetId: p.type === 'image' ? p.assetId : '', scaleMode: 'fill', ...base };
  const stops: ColorStop[] =
    p.type === 'linear' || p.type === 'radial' || p.type === 'angular'
      ? p.stops
      : [
          { position: 0, color: mainColor, opacity: 1 },
          { position: 1, color: mainColor === '#ffffff' ? '#000000' : '#ffffff', opacity: 1 },
        ];
  return { type, stops: structuredClone(stops), angle: 'angle' in p ? p.angle : 0, ...base } as GradientPaint;
}

/** CSS background preview of a paint (for swatches). */
export function paintCss(p: Paint): string {
  if (p.type === 'solid') {
    const { r, g, b } = hexToRgb(p.color);
    return `rgba(${r},${g},${b},${p.opacity})`;
  }
  if (p.type === 'image') return p.assetId ? `center / cover no-repeat url("${assetUrl(p.assetId)}")` : '#e6e5ee';
  const stops = [...p.stops]
    .sort((a, b) => a.position - b.position)
    .map((s) => {
      const { r, g, b } = hexToRgb(s.color);
      return `rgba(${r},${g},${b},${s.opacity * p.opacity}) ${Math.round(s.position * 100)}%`;
    })
    .join(', ');
  const list = stops || 'transparent, transparent';
  if (p.type === 'linear') return `linear-gradient(${p.angle + 90}deg, ${list})`;
  if (p.type === 'radial') return `radial-gradient(closest-side, ${list})`;
  return `conic-gradient(from ${p.angle + 90}deg, ${list})`;
}

/** Interpolated color at a position (for adding stops). */
function colorAt(stops: ColorStop[], pos: number): { color: string; opacity: number } {
  const s = [...stops].sort((a, b) => a.position - b.position);
  if (!s.length) return { color: '#000000', opacity: 1 };
  if (pos <= s[0].position) return { color: s[0].color, opacity: s[0].opacity };
  for (let i = 1; i < s.length; i++) {
    if (pos <= s[i].position) {
      const a = s[i - 1];
      const b = s[i];
      const t = (pos - a.position) / Math.max(1e-6, b.position - a.position);
      const ca = hexToRgb(a.color);
      const cb = hexToRgb(b.color);
      return {
        color: rgbToHex({ r: ca.r + (cb.r - ca.r) * t, g: ca.g + (cb.g - ca.g) * t, b: ca.b + (cb.b - ca.b) * t }),
        opacity: a.opacity + (b.opacity - a.opacity) * t,
      };
    }
  }
  const last = s[s.length - 1];
  return { color: last.color, opacity: last.opacity };
}

function GradientBar({
  paint,
  selected,
  onSelect,
  onChange,
}: {
  paint: GradientPaint;
  selected: number;
  onSelect: (i: number) => void;
  onChange: (p: GradientPaint, phase: ColorPhase) => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ index: number; started: boolean } | null>(null);
  const posFromEvent = (e: React.PointerEvent) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  const linear = `linear-gradient(to right, ${[...paint.stops]
    .sort((a, b) => a.position - b.position)
    .map((s) => {
      const { r, g, b } = hexToRgb(s.color);
      return `rgba(${r},${g},${b},${s.opacity}) ${s.position * 100}%`;
    })
    .join(', ')})`;

  return (
    <div className="pp-gbar-wrap">
      <div
        ref={barRef}
        className="pp-gbar"
        title="Click to add a color stop"
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget && !(e.target as Element).classList.contains('pp-gbar-fill')) return;
          const pos = posFromEvent(e);
          const c = colorAt(paint.stops, pos);
          const stops = [...paint.stops, { position: pos, ...c }];
          onChange({ ...paint, stops }, 'start');
          onSelect(stops.length - 1);
        }}
      >
        <div className="pp-gbar-fill" style={{ background: linear }} />
        {paint.stops.map((s, i) => (
          <button
            key={i}
            type="button"
            className={`pp-gstop${i === selected ? ' is-selected' : ''}`}
            style={{ left: `${s.position * 100}%`, background: s.color }}
            aria-label={`Color stop ${i + 1} at ${Math.round(s.position * 100)}%`}
            aria-pressed={i === selected}
            onPointerDown={(e) => {
              e.stopPropagation();
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              onSelect(i);
              drag.current = { index: i, started: false };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              const stops = paint.stops.map((st, j) => (j === d.index ? { ...st, position: Math.round(posFromEvent(e) * 1000) / 1000 } : st));
              onChange({ ...paint, stops }, d.started ? 'continue' : 'start');
              d.started = true;
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                const d = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 0.1 : 0.01);
                const stops = paint.stops.map((st, j) => (j === i ? { ...st, position: Math.min(1, Math.max(0, st.position + d)) } : st));
                onChange({ ...paint, stops }, 'start');
              } else if ((e.key === 'Delete' || e.key === 'Backspace') && paint.stops.length > 2) {
                e.preventDefault();
                onChange({ ...paint, stops: paint.stops.filter((_, j) => j !== i) }, 'start');
                onSelect(0);
              }
            }}
          />
        ))}
      </div>
    </div>
  );
}

export function PaintEditor({
  paint,
  onChange,
  doc,
  styles,
  onPickStyle,
  allowImage = true,
}: {
  paint: Paint;
  onChange: (p: Paint, phase: ColorPhase) => void;
  doc: FacetDoc | null;
  styles?: SharedStyle[];
  onPickStyle?: (s: SharedStyle) => void;
  allowImage?: boolean;
}) {
  const [stopIndex, setStopIndex] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileId = useEditor((s) => s.fileId);
  const types = allowImage ? PAINT_TYPES : PAINT_TYPES.filter((t) => t.value !== 'image');

  const upload = async (file: File) => {
    if (!fileId) {
      setError('Save the file before adding images.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const { asset } = await api.post<{ asset: Asset }>(`/files/${fileId}/assets`, form);
      if (paint.type === 'image') onChange({ ...paint, assetId: asset.id }, 'start');
      else onChange({ ...(convertPaint(paint, 'image') as ImagePaint), assetId: asset.id }, 'start');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const isGradient = paint.type === 'linear' || paint.type === 'radial' || paint.type === 'angular';
  const sel = isGradient ? Math.min(stopIndex, paint.stops.length - 1) : 0;

  return (
    <div className="pp-paint-editor">
      <div className="pp-row">
        <Select
          label="Paint type"
          value={paint.type}
          options={types}
          onChange={(t) => {
            setStopIndex(0);
            onChange(convertPaint(paint, t), 'start');
          }}
        />
        {(paint.type === 'linear' || paint.type === 'angular') && (
          <NumberField
            label="Gradient angle"
            icon="∠"
            value={paint.angle}
            precision={1}
            suffix="°"
            onChange={(f, phase) => onChange({ ...paint, angle: ((f(paint.angle) % 360) + 360) % 360 }, phase)}
          />
        )}
      </div>
      {isGradient && (
        <>
          <GradientBar paint={paint} selected={sel} onSelect={setStopIndex} onChange={(p, ph) => onChange(p, ph)} />
          <div className="pp-row pp-stop-row">
            <NumberField
              label="Stop position"
              icon="Pos"
              value={paint.stops[sel]?.position ?? 0}
              scale={100}
              precision={0}
              suffix="%"
              min={0}
              max={1}
              onChange={(f, phase) => {
                const stops = paint.stops.map((s, j) => (j === sel ? { ...s, position: f(s.position) } : s));
                onChange({ ...paint, stops }, phase);
              }}
            />
            <button
              type="button"
              className="pp-btn"
              disabled={paint.stops.length <= 2}
              onClick={() => {
                onChange({ ...paint, stops: paint.stops.filter((_, j) => j !== sel) }, 'start');
                setStopIndex(0);
              }}
            >
              Remove stop
            </button>
            <button
              type="button"
              className="pp-btn"
              aria-label="Reverse gradient"
              title="Reverse gradient"
              onClick={() => onChange({ ...paint, stops: paint.stops.map((s) => ({ ...s, position: 1 - s.position })) }, 'start')}
            >
              ⇄
            </button>
          </div>
        </>
      )}
      {paint.type === 'image' ? (
        <div className="pp-image-edit">
          <div className="pp-image-preview" style={{ background: paintCss(paint) }}>
            {!paint.assetId && <IcImage size={28} />}
          </div>
          <div className="pp-row">
            <Select
              label="Image scale mode"
              value={paint.scaleMode}
              options={[
                { value: 'fill', label: 'Fill' },
                { value: 'fit', label: 'Fit' },
                { value: 'tile', label: 'Tile' },
                { value: 'stretch', label: 'Stretch' },
              ]}
              onChange={(m) => onChange({ ...paint, scaleMode: m }, 'start')}
            />
            <button type="button" className="pp-btn" disabled={uploading} onClick={() => fileInput.current?.click()}>
              {uploading ? 'Uploading…' : paint.assetId ? 'Replace image' : 'Upload image'}
            </button>
          </div>
          {error && (
            <div className="pp-error" role="alert">
              {error}
            </div>
          )}
        </div>
      ) : (
        <ColorPicker
          hex={paint.type === 'solid' ? paint.color : (paint.stops[sel]?.color ?? '#000000')}
          alpha={paint.type === 'solid' ? paint.opacity : (paint.stops[sel]?.opacity ?? 1)}
          doc={doc}
          styles={styles}
          onPickStyle={onPickStyle}
          onChange={(hex, alpha, phase) => {
            if (paint.type === 'solid') onChange({ ...paint, color: hex, opacity: alpha }, phase);
            else {
              const stops = paint.stops.map((s, j) => (j === sel ? { ...s, color: hex, opacity: alpha } : s));
              onChange({ ...paint, stops }, phase);
            }
          }}
        />
      )}
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        hidden
        aria-label="Image file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void upload(f);
        }}
      />
    </div>
  );
}
