// HSV color picker: saturation/value square, hue + alpha sliders, hex/RGB/HSL inputs, eyedropper,
// document colors and shared color styles.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FacetDoc, SharedStyle } from '@facet/shared';
import {
  hexToHsv,
  hexToRgb,
  hslToRgb,
  hsvToHex,
  parseHex,
  rgbToHex,
  rgbToHsl,
  type HSV,
} from './color';
import { IcEyedropper } from './icons';

export type ColorPhase = 'start' | 'continue';

export interface ColorPickerProps {
  hex: string;
  alpha: number;
  onChange: (hex: string, alpha: number, phase: ColorPhase) => void;
  doc?: FacetDoc | null;
  /** Shared fill styles to show; clicking one calls onPickStyle. */
  styles?: SharedStyle[];
  onPickStyle?: (style: SharedStyle) => void;
}

type Mode = 'hex' | 'rgb' | 'hsl';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

interface EyeDropperCtor {
  new (): { open(): Promise<{ sRGBHex: string }> };
}

/** Most used solid colors in the document (for quick reuse). */
export function documentColors(doc: FacetDoc, limit = 16): string[] {
  const counts = new Map<string, number>();
  for (const n of doc.allNodes()) {
    for (const p of [...n.fills, ...n.strokes]) {
      if (p.type === 'solid') counts.set(p.color, (counts.get(p.color) ?? 0) + 1);
      else if (p.type !== 'image') for (const s of p.stops) counts.set(s.color, (counts.get(s.color) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([c]) => c);
}

function useDrag(onMove: (x: number, y: number, phase: ColorPhase) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const handle = (e: React.PointerEvent, phase: ColorPhase) => {
    const r = ref.current!.getBoundingClientRect();
    onMove(clamp01((e.clientX - r.left) / r.width), clamp01((e.clientY - r.top) / r.height), phase);
  };
  return {
    ref,
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      dragging.current = true;
      (e.currentTarget as HTMLElement).focus();
      handle(e, 'start');
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (dragging.current) handle(e, 'continue');
    },
    onPointerUp: () => {
      dragging.current = false;
    },
  };
}

export function ColorPicker({ hex, alpha, onChange, doc, styles, onPickStyle }: ColorPickerProps) {
  const [hsv, setHsv] = useState<HSV>(() => hexToHsv(hex));
  const [mode, setMode] = useState<Mode>('hex');
  // keep hue/saturation when the incoming hex is the same color (e.g. grey loses hue)
  useEffect(() => {
    if (hsvToHex(hsv) !== hex) setHsv(hexToHsv(hex));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hex]);

  const emit = (next: HSV, a: number, phase: ColorPhase) => {
    setHsv(next);
    onChange(hsvToHex(next), a, phase);
  };

  const sv = useDrag((x, y, phase) => emit({ ...hsv, s: x, v: 1 - y }, alpha, phase));
  const hue = useDrag((x, _y, phase) => emit({ ...hsv, h: x * 360 }, alpha, phase));
  const alp = useDrag((x, _y, phase) => onChange(hex, Math.round(x * 100) / 100, phase));

  const svKeys = (e: React.KeyboardEvent) => {
    const d = e.shiftKey ? 0.1 : 0.01;
    let { s, v } = hsv;
    if (e.key === 'ArrowLeft') s -= d;
    else if (e.key === 'ArrowRight') s += d;
    else if (e.key === 'ArrowUp') v += d;
    else if (e.key === 'ArrowDown') v -= d;
    else return;
    e.preventDefault();
    emit({ ...hsv, s: clamp01(s), v: clamp01(v) }, alpha, 'start');
  };
  const sliderKeys = (kind: 'hue' | 'alpha') => (e: React.KeyboardEvent) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    if (kind === 'hue') emit({ ...hsv, h: (hsv.h + dir * (e.shiftKey ? 10 : 1) + 360) % 360 }, alpha, 'start');
    else onChange(hex, clamp01(Math.round((alpha + dir * (e.shiftKey ? 0.1 : 0.01)) * 100) / 100), 'start');
  };

  const eyeDropper = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
  const pickFromScreen = async () => {
    if (!eyeDropper) return;
    try {
      const res = await new eyeDropper().open();
      const p = parseHex(res.sRGBHex);
      if (p) onChange(p.hex, alpha, 'start');
    } catch {
      /* cancelled */
    }
  };

  const docColors = useMemo(() => (doc ? documentColors(doc) : []), [doc]);
  const hueHex = hsvToHex({ h: hsv.h, s: 1, v: 1 });
  const { r, g, b } = hexToRgb(hex);

  return (
    <div className="pp-picker">
      <div
        {...sv}
        className="pp-sv"
        style={{ background: hueHex }}
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuetext={`saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        onKeyDown={svKeys}
      >
        <div className="pp-sv-white" />
        <div className="pp-sv-black" />
        <div className="pp-sv-thumb" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }} />
      </div>
      <div className="pp-picker-row">
        <button
          type="button"
          className="pp-icon-btn"
          aria-label="Pick color from screen"
          title={eyeDropper ? 'Pick color from screen' : 'Eyedropper is not supported in this browser'}
          disabled={!eyeDropper}
          onClick={pickFromScreen}
        >
          <IcEyedropper />
        </button>
        <div className="pp-sliders">
          <div
            {...hue}
            className="pp-hue"
            role="slider"
            tabIndex={0}
            aria-label="Hue"
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(hsv.h)}
            onKeyDown={sliderKeys('hue')}
          >
            <div className="pp-slider-thumb" style={{ left: `${(hsv.h / 360) * 100}%`, background: hueHex }} />
          </div>
          <div
            {...alp}
            className="pp-alpha"
            role="slider"
            tabIndex={0}
            aria-label="Opacity"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(alpha * 100)}
            onKeyDown={sliderKeys('alpha')}
          >
            <div className="pp-alpha-fill" style={{ background: `linear-gradient(to right, transparent, ${hex})` }} />
            <div className="pp-slider-thumb" style={{ left: `${alpha * 100}%`, background: hex }} />
          </div>
        </div>
      </div>
      <div className="pp-picker-inputs">
        <select className="pp-select pp-mode" aria-label="Color format" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
          <option value="hex">Hex</option>
          <option value="rgb">RGB</option>
          <option value="hsl">HSL</option>
        </select>
        {mode === 'hex' && (
          <ChannelInput
            label="Hex"
            value={hex.slice(1).toUpperCase()}
            wide
            onCommit={(t) => {
              const p = parseHex(t);
              if (p) onChange(p.hex, p.alpha ?? alpha, 'start');
            }}
          />
        )}
        {mode === 'rgb' &&
          (['r', 'g', 'b'] as const).map((k) => (
            <ChannelInput
              key={k}
              label={k.toUpperCase()}
              value={String(Math.round({ r, g, b }[k]))}
              onCommit={(t) => {
                const v = Number(t);
                if (!Number.isFinite(v)) return;
                onChange(rgbToHex({ r, g, b, [k]: Math.max(0, Math.min(255, v)) }), alpha, 'start');
              }}
            />
          ))}
        {mode === 'hsl' &&
          (() => {
            const hsl = rgbToHsl({ r, g, b });
            const vals = { h: Math.round(hsv.h), s: Math.round(hsl.s * 100), l: Math.round(hsl.l * 100) };
            return (['h', 's', 'l'] as const).map((k) => (
              <ChannelInput
                key={k}
                label={k.toUpperCase()}
                value={String(vals[k])}
                onCommit={(t) => {
                  const v = Number(t);
                  if (!Number.isFinite(v)) return;
                  const next = { h: vals.h, s: hsl.s, l: hsl.l, [k]: k === 'h' ? v : Math.max(0, Math.min(100, v)) / 100 };
                  onChange(rgbToHex(hslToRgb(next)), alpha, 'start');
                }}
              />
            ));
          })()}
        <ChannelInput
          label="Opacity %"
          value={String(Math.round(alpha * 100))}
          suffix="%"
          onCommit={(t) => {
            const v = Number(t.replace('%', ''));
            if (Number.isFinite(v)) onChange(hex, clamp01(v / 100), 'start');
          }}
        />
      </div>
      {docColors.length > 0 && (
        <div className="pp-swatches" aria-label="Document colors" role="group">
          <div className="pp-swatches-title">Document colors</div>
          <div className="pp-swatch-grid">
            {docColors.map((c) => (
              <button
                key={c}
                type="button"
                className="pp-swatch-btn"
                style={{ background: c }}
                aria-label={`Use ${c}`}
                title={c}
                onClick={() => onChange(c, alpha, 'start')}
              />
            ))}
          </div>
        </div>
      )}
      {styles && styles.length > 0 && (
        <div className="pp-swatches" role="group" aria-label="Color styles">
          <div className="pp-swatches-title">Color styles</div>
          {styles.map((s) => {
            const p = s.fills?.[s.fills.length - 1];
            const bg = p?.type === 'solid' ? p.color : '#cccccc';
            return (
              <button key={s.id} type="button" className="pp-style-row" onClick={() => onPickStyle?.(s)}>
                <span className="pp-chip" style={{ background: bg }} aria-hidden="true" />
                <span>{s.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ChannelInput({
  label,
  value,
  onCommit,
  wide,
  suffix,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  wide?: boolean;
  suffix?: string;
}) {
  const [text, setText] = useState(value);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) setText(value);
  }, [value, focus]);
  return (
    <input
      className={`pp-channel${wide ? ' is-wide' : ''}`}
      aria-label={label}
      title={label}
      value={focus ? text : value + (suffix ?? '')}
      spellCheck={false}
      onFocus={(e) => {
        setFocus(true);
        setText(value);
        requestAnimationFrame(() => e.target.select());
      }}
      onBlur={() => {
        setFocus(false);
        if (text !== value) onCommit(text);
      }}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}
