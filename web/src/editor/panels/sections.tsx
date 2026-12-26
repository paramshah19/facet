// Properties panel sections. Each acts on every selected node (multi-select shows "Mixed").
import { useState } from 'react';
import {
  DEFAULT_AUTO_LAYOUT,
  DEFAULT_TEXT_STYLE,
  FRAME_LIKE_TYPES,
  dropShadow,
  multiply,
  scale as scaleM,
  translate,
  type AutoLayout,
  type BlendMode,
  type ConstraintH,
  type ConstraintV,
  type Effect,
  type SceneNode,
  type SizingMode,
  type TextStyleProps,
} from '@facet/shared';
import { getCommand, runCommand } from '../commands';
import { alignSelection, distributeSelection, flipSelection } from '../engine/actions';
import { constraintPatches, snapshotItems, applyWorldTransform } from '../engine/transform';
import { isAutoLayoutFrame } from '../layout/autoLayout';
import { addAutoLayout, removeAutoLayout } from '../layout/addAutoLayout';
import { useEditor } from '../state/store';
import { ColorPicker } from './ColorPicker';
import { Checkbox, IconButton, NumberField, Section, Segmented, Select, type NumberChange } from './controls';
import { MIXED, mixedValue, type Mixed, type PanelContext } from './hooks';
import * as Ic from './icons';
import { Popover } from './Popover';
import { StyleChip, StylePicker, Swatch } from './PaintList';
import { STYLE_LINK_KEY, applyStyle, createStyleFromNode, detachStyle, getStyle } from './styles';

const r2 = (v: number) => Math.round(v * 100) / 100;

/** NumberField onChange that maps one numeric property on every node. */
function numProp(ctx: PanelContext, key: 'x' | 'y' | 'rotation' | 'opacity' | 'strokeWidth' | 'cornerRadius'): NumberChange {
  return (f, phase) => ctx.update((n) => ({ [key]: r2(f(n[key])) }), phase);
}

// ---------------- alignment ----------------

const ALIGN_COMMANDS: { op: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'; ids: string[]; label: string; icon: React.ReactNode }[] = [
  { op: 'left', ids: ['arrange.alignLeft', 'arrange.align-left'], label: 'Align left', icon: <Ic.IcAlignLeft /> },
  { op: 'hcenter', ids: ['arrange.alignHCenter', 'arrange.align-hcenter', 'arrange.align-center-h', 'arrange.align-h-center'], label: 'Align horizontal centers', icon: <Ic.IcAlignHCenter /> },
  { op: 'right', ids: ['arrange.alignRight', 'arrange.align-right'], label: 'Align right', icon: <Ic.IcAlignRight /> },
  { op: 'top', ids: ['arrange.alignTop', 'arrange.align-top'], label: 'Align top', icon: <Ic.IcAlignTop /> },
  { op: 'vcenter', ids: ['arrange.alignVCenter', 'arrange.align-vcenter', 'arrange.align-center-v', 'arrange.align-v-center'], label: 'Align vertical centers', icon: <Ic.IcAlignVCenter /> },
  { op: 'bottom', ids: ['arrange.alignBottom', 'arrange.align-bottom'], label: 'Align bottom', icon: <Ic.IcAlignBottom /> },
];

/** Runs the engine's registered command when there is one, else the engine action directly. */
function runFirst(ids: string[], fallback: () => void) {
  for (const id of ids) if (getCommand(id)) return void runCommand(id);
  fallback();
}

export function AlignmentRow({ ctx }: { ctx: PanelContext }) {
  const single = ctx.nodes.length === 1;
  const parent = single ? ctx.doc.getParent(ctx.nodes[0].id) : undefined;
  const canAlign = !ctx.readOnly && (ctx.nodes.length > 1 || (single && !!parent && parent.type !== 'page'));
  return (
    <div className="pp-align-row" role="toolbar" aria-label="Alignment">
      {ALIGN_COMMANDS.map((a) => (
        <IconButton key={a.op} label={a.label} disabled={!canAlign} onClick={() => runFirst(a.ids, () => alignSelection(a.op))}>
          {a.icon}
        </IconButton>
      ))}
      <IconButton
        label="Distribute horizontal spacing"
        disabled={ctx.readOnly || ctx.nodes.length < 3}
        onClick={() => runFirst(['arrange.distributeH', 'arrange.distribute-h', 'arrange.distribute-horizontal'], () => distributeSelection('x'))}
      >
        <Ic.IcDistH />
      </IconButton>
      <IconButton
        label="Distribute vertical spacing"
        disabled={ctx.readOnly || ctx.nodes.length < 3}
        onClick={() => runFirst(['arrange.distributeV', 'arrange.distribute-v', 'arrange.distribute-vertical'], () => distributeSelection('y'))}
      >
        <Ic.IcDistV />
      </IconButton>
    </div>
  );
}

// ---------------- position & size ----------------

function resizePatch(ctx: PanelContext, n: SceneNode, w: number, h: number): Map<string, Partial<SceneNode>> {
  const out = new Map<string, Partial<SceneNode>>();
  w = Math.max(n.type === 'line' ? 0 : 0.01, r2(w));
  h = n.type === 'line' ? 0 : Math.max(0.01, r2(h));
  if (n.type === 'group') {
    // scale the group's subtree about its top-left corner in page space
    const world = ctx.doc.getWorldMatrix(n.id);
    const origin = { x: world[4], y: world[5] };
    const sx = n.width ? w / n.width : 1;
    const sy = n.height ? h / n.height : 1;
    const T = multiply(translate(origin.x, origin.y), multiply(scaleM(sx, sy), translate(-origin.x, -origin.y)));
    const items = snapshotItems(ctx.doc, [n.id], () => true);
    for (const [id, p] of applyWorldTransform(items, T, (pid) => ctx.doc.getWorldMatrix(pid))) out.set(id, p);
    return out;
  }
  const patch: Partial<SceneNode> = { width: w, height: h };
  if (n.type === 'text') {
    if (h !== n.height) patch.textAutoResize = 'none';
    else if (w !== n.width && n.textAutoResize === 'width') patch.textAutoResize = 'height';
  }
  // a child of an auto-layout frame resized by hand becomes fixed on that axis
  if (FRAME_LIKE_TYPES.has(n.type) && !isAutoLayoutFrame(n) && ctx.doc.getChildIds(n.id).length) {
    for (const [id, p] of constraintPatches(n, ctx.doc.getChildren(n.id), n.width, n.height, w, h)) out.set(id, p);
  }
  if (w !== n.width && n.sizingH && n.sizingH !== 'fixed') patch.sizingH = 'fixed';
  if (h !== n.height && n.sizingV && n.sizingV !== 'fixed') patch.sizingV = 'fixed';
  if (w !== n.width && n.layoutGrow === 1) {
    const p = ctx.doc.getParent(n.id);
    if (p?.layout?.mode === 'horizontal') patch.layoutGrow = 0;
  }
  out.set(n.id, patch);
  return out;
}

export function TransformSection({ ctx }: { ctx: PanelContext }) {
  const { nodes, readOnly } = ctx;
  const [lockRatio, setLockRatio] = useState(false);
  const [independent, setIndependent] = useState(false);
  const x = mixedValue(nodes, (n) => n.x);
  const y = mixedValue(nodes, (n) => n.y);
  const w = mixedValue(nodes, (n) => n.width);
  const h = mixedValue(nodes, (n) => n.height);
  const rot = mixedValue(nodes, (n) => n.rotation);
  const hasRadius = nodes.every((n) => n.type === 'rectangle' || FRAME_LIKE_TYPES.has(n.type));
  const radius = mixedValue(nodes, (n) => n.cornerRadius);
  const radii = mixedValue(nodes, (n) => n.cornerRadii);
  const showCorners = independent || (radii !== MIXED && radii !== null);
  const isLine = nodes.every((n) => n.type === 'line');

  const size = (axis: 'w' | 'h'): NumberChange => (f, phase) => {
    if (readOnly) return;
    if (phase === 'start') ctx.doc.stopCapturing();
    ctx.doc.transact(() => {
      for (const n0 of nodes) {
        const n = ctx.doc.getNode(n0.id);
        if (!n) continue;
        let nw = axis === 'w' ? f(n.width) : n.width;
        let nh = axis === 'h' ? f(n.height) : n.height;
        if (lockRatio && n.width && n.height) {
          if (axis === 'w') nh = (nw / n.width) * n.height;
          else nw = (nh / n.height) * n.width;
        }
        for (const [id, p] of resizePatch(ctx, n, nw, nh)) ctx.doc.updateNode(id, p);
      }
    });
  };

  return (
    <Section title="Position & size">
      <div className="pp-grid2">
        <NumberField label="X position" icon="X" value={x} onChange={numProp(ctx, 'x')} disabled={readOnly} />
        <NumberField label="Y position" icon="Y" value={y} onChange={numProp(ctx, 'y')} disabled={readOnly} />
        <NumberField label="Width" icon="W" value={w} min={0} onChange={size('w')} disabled={readOnly} />
        <div className="pp-with-btn">
          <NumberField label="Height" icon="H" value={h} min={0} onChange={size('h')} disabled={readOnly || isLine} />
          <IconButton label={lockRatio ? 'Unlock proportions' : 'Constrain proportions'} active={lockRatio} onClick={() => setLockRatio(!lockRatio)}>
            {lockRatio ? <Ic.IcLink /> : <Ic.IcUnlink />}
          </IconButton>
        </div>
        <NumberField
          label="Rotation"
          icon={<Ic.IcRotate size={12} />}
          value={rot}
          suffix="°"
          precision={1}
          disabled={readOnly}
          onChange={(f, phase) =>
            ctx.update((n) => {
              let v = f(n.rotation) % 360;
              if (v > 180) v -= 360;
              if (v <= -180) v += 360;
              return { rotation: r2(v) };
            }, phase)
          }
        />
        <div className="pp-btn-group">
          <IconButton label="Flip horizontal" disabled={readOnly} onClick={() => runFirst(['object.flipH', 'object.flip-h', 'arrange.flip-h'], () => flipSelection('x'))}>
            <Ic.IcFlipH />
          </IconButton>
          <IconButton label="Flip vertical" disabled={readOnly} onClick={() => runFirst(['object.flipV', 'object.flip-v', 'arrange.flip-v'], () => flipSelection('y'))}>
            <Ic.IcFlipV />
          </IconButton>
        </div>
        {hasRadius && !showCorners && (
          <div className="pp-with-btn pp-span2">
            <NumberField label="Corner radius" icon={<Ic.IcRadius size={12} />} value={radius} min={0} onChange={numProp(ctx, 'cornerRadius')} disabled={readOnly} />
            <IconButton label="Independent corners" active={false} onClick={() => setIndependent(true)}>
              <Ic.IcCorners />
            </IconButton>
          </div>
        )}
      </div>
      {hasRadius && showCorners && (
        <div className="pp-corners">
          {(['Top left', 'Top right', 'Bottom right', 'Bottom left'] as const).map((label, i) => (
            <NumberField
              key={label}
              label={`${label} radius`}
              icon={['↖', '↗', '↘', '↙'][i]}
              min={0}
              value={mixedValue(nodes, (n) => (n.cornerRadii ?? [n.cornerRadius, n.cornerRadius, n.cornerRadius, n.cornerRadius])[i])}
              disabled={readOnly}
              onChange={(f, phase) =>
                ctx.update((n) => {
                  const cur = [...(n.cornerRadii ?? [n.cornerRadius, n.cornerRadius, n.cornerRadius, n.cornerRadius])] as [number, number, number, number];
                  cur[i] = Math.max(0, r2(f(cur[i])));
                  return { cornerRadii: cur };
                }, phase)
              }
            />
          ))}
          <IconButton
            label="Uniform corners"
            active
            onClick={() => {
              setIndependent(false);
              ctx.update((n) => ({ cornerRadius: n.cornerRadii ? n.cornerRadii[0] : n.cornerRadius, cornerRadii: null }));
            }}
          >
            <Ic.IcCorners />
          </IconButton>
        </div>
      )}
    </Section>
  );
}

// ---------------- frame / resizing / constraints ----------------

const H_CONSTRAINTS: { value: ConstraintH; label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'left-right', label: 'Left & right' },
  { value: 'center', label: 'Center' },
  { value: 'scale', label: 'Scale' },
];
const V_CONSTRAINTS: { value: ConstraintV; label: string }[] = [
  { value: 'top', label: 'Top' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'top-bottom', label: 'Top & bottom' },
  { value: 'center', label: 'Center' },
  { value: 'scale', label: 'Scale' },
];

export function FrameSection({ ctx }: { ctx: PanelContext }) {
  const { nodes, doc, readOnly } = ctx;
  const frames = nodes.every((n) => FRAME_LIKE_TYPES.has(n.type));
  const parents = nodes.map((n) => doc.getParent(n.id));
  const inAutoLayout = parents.every((p) => isAutoLayoutFrame(p));
  const inPlainFrame = parents.every((p) => !!p && FRAME_LIKE_TYPES.has(p.type) && !isAutoLayoutFrame(p));
  const allAutoLayout = nodes.every((n) => isAutoLayoutFrame(n));
  const absolute = mixedValue(nodes, (n) => n.layoutPositioning === 'absolute');
  const showResizing = allAutoLayout || inAutoLayout;
  if (!frames && !showResizing && !inPlainFrame && !(inAutoLayout && absolute === true)) return null;

  const sizingOptions = (axis: 'h' | 'v') => {
    const opts: { value: SizingMode; label: string }[] = [{ value: 'fixed', label: 'Fixed' }];
    if (allAutoLayout || nodes.every((n) => n.type === 'text')) opts.push({ value: 'hug', label: 'Hug contents' });
    if (inAutoLayout && absolute !== true) opts.push({ value: 'fill', label: 'Fill container' });
    void axis;
    return opts;
  };
  const setSizing = (axis: 'h' | 'v', mode: SizingMode) =>
    ctx.update((n) => {
      const p: Partial<SceneNode> = axis === 'h' ? { sizingH: mode } : { sizingV: mode };
      const parent = doc.getParent(n.id);
      if (n.type === 'text') {
        // text "hug" = auto size on that axis
        if (axis === 'h') p.textAutoResize = mode === 'hug' ? 'width' : n.textAutoResize === 'width' ? 'height' : n.textAutoResize;
        if (axis === 'v') p.textAutoResize = mode === 'hug' ? (n.textAutoResize === 'width' ? 'width' : 'height') : 'none';
      }
      if (isAutoLayoutFrame(parent)) {
        const main = parent!.layout!.mode === 'horizontal' ? 'h' : 'v';
        if (axis === main) p.layoutGrow = mode === 'fill' ? 1 : 0;
        else p.layoutAlignSelf = mode === 'fill' ? 'stretch' : 'inherit';
      }
      return p;
    });
  const sizingValue = (axis: 'h' | 'v') =>
    mixedValue(nodes, (n): SizingMode => {
      if (n.type === 'text' && !n.sizingH && !n.sizingV) {
        if (axis === 'h') return n.textAutoResize === 'width' ? 'hug' : 'fixed';
        return n.textAutoResize === 'none' ? 'fixed' : 'hug';
      }
      return (axis === 'h' ? n.sizingH : n.sizingV) ?? 'fixed';
    });

  return (
    <Section title={frames ? 'Frame' : 'Layout'}>
      {frames && (
        <Checkbox
          label="Clip content"
          checked={mixedValue(nodes, (n) => !!n.clipContent)}
          disabled={readOnly}
          onChange={(v) => ctx.update(() => ({ clipContent: v }))}
        />
      )}
      {showResizing && (
        <div className="pp-grid2">
          <label className="pp-field">
            <span className="pp-field-label">Width</span>
            <Select label="Horizontal resizing" value={sizingValue('h')} options={sizingOptions('h')} onChange={(m) => setSizing('h', m)} disabled={readOnly} />
          </label>
          <label className="pp-field">
            <span className="pp-field-label">Height</span>
            <Select label="Vertical resizing" value={sizingValue('v')} options={sizingOptions('v')} onChange={(m) => setSizing('v', m)} disabled={readOnly} />
          </label>
        </div>
      )}
      {inAutoLayout && (
        <Checkbox
          label="Absolute position (ignore auto layout)"
          checked={absolute}
          disabled={readOnly}
          onChange={(v) => ctx.update(() => ({ layoutPositioning: v ? 'absolute' : 'auto' }))}
        />
      )}
      {(inPlainFrame || (inAutoLayout && absolute === true)) && (
        <div className="pp-grid2">
          <label className="pp-field">
            <span className="pp-field-label">Horizontal</span>
            <Select
              label="Horizontal constraint"
              value={mixedValue(nodes, (n) => n.constraints.horizontal)}
              options={H_CONSTRAINTS}
              disabled={readOnly}
              onChange={(v) => ctx.update((n) => ({ constraints: { ...n.constraints, horizontal: v } }))}
            />
          </label>
          <label className="pp-field">
            <span className="pp-field-label">Vertical</span>
            <Select
              label="Vertical constraint"
              value={mixedValue(nodes, (n) => n.constraints.vertical)}
              options={V_CONSTRAINTS}
              disabled={readOnly}
              onChange={(v) => ctx.update((n) => ({ constraints: { ...n.constraints, vertical: v } }))}
            />
          </label>
        </div>
      )}
    </Section>
  );
}

// ---------------- auto layout ----------------

type Pos = 'start' | 'center' | 'end';
const POS: Pos[] = ['start', 'center', 'end'];

export function AutoLayoutSection({ ctx }: { ctx: PanelContext }) {
  const { nodes, doc, readOnly } = ctx;
  const [perSide, setPerSide] = useState(false);
  if (!nodes.length || !nodes.every((n) => FRAME_LIKE_TYPES.has(n.type))) return null;
  const on = nodes.every((n) => isAutoLayoutFrame(n));
  const add = () => {
    doc.stopCapturing();
    for (const n of nodes) if (!isAutoLayoutFrame(n)) addAutoLayout(doc, [n.id]);
  };
  if (!on) {
    return (
      <Section
        title="Auto layout"
        empty
        actions={
          <IconButton label="Add auto layout (Shift+A)" disabled={readOnly} onClick={add}>
            <Ic.IcPlus />
          </IconButton>
        }
      />
    );
  }
  const L = <K extends keyof AutoLayout>(k: K): Mixed<AutoLayout[K]> => mixedValue(nodes, (n) => (n.layout ?? DEFAULT_AUTO_LAYOUT)[k]);
  const setL = (patch: (l: AutoLayout) => Partial<AutoLayout>, phase: 'start' | 'continue' = 'start') =>
    ctx.update((n) => {
      const l = { ...DEFAULT_AUTO_LAYOUT, ...n.layout };
      return { layout: { ...l, ...patch(l) } };
    }, phase);
  const num = (k: 'gap' | 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft'): NumberChange => (f, phase) =>
    setL((l) => ({ [k]: Math.max(0, r2(f(l[k]))) }), phase);
  const mode = L('mode');
  const justify = L('justify');
  const align = L('align');
  const horizontal = mode === 'horizontal';

  // 3×3 grid: column = horizontal position, row = vertical position
  const cellActive = (col: Pos, row: Pos) => {
    if (justify === MIXED || align === MIXED) return false;
    const main = horizontal ? col : row;
    const cross = horizontal ? row : col;
    const j = justify === 'space-between' ? null : justify;
    const a = align === 'stretch' ? 'start' : align;
    return (j === null || j === main) && a === cross;
  };
  const pickCell = (col: Pos, row: Pos) =>
    setL((l) => {
      const main = l.mode === 'horizontal' ? col : row;
      const cross = l.mode === 'horizontal' ? row : col;
      return { justify: l.justify === 'space-between' ? 'space-between' : main, align: l.align === 'stretch' ? 'stretch' : cross };
    });

  return (
    <Section
      title="Auto layout"
      actions={
        <IconButton
          label="Remove auto layout"
          disabled={readOnly}
          onClick={() => {
            doc.stopCapturing();
            doc.transact(() => nodes.forEach((n) => removeAutoLayout(doc, n.id)));
          }}
        >
          <Ic.IcMinus />
        </IconButton>
      }
    >
      <div className="pp-row">
        <Segmented
          label="Direction"
          value={mode === 'none' ? MIXED : mode}
          disabled={readOnly}
          options={[
            { value: 'horizontal', label: 'Horizontal', icon: <Ic.IcArrowRight /> },
            { value: 'vertical', label: 'Vertical', icon: <Ic.IcArrowDown /> },
          ]}
          onChange={(m) => setL(() => ({ mode: m }))}
        />
        <IconButton label="Wrap" active={L('wrap') === true} disabled={readOnly} onClick={() => setL((l) => ({ wrap: !l.wrap }))}>
          <Ic.IcWrap />
        </IconButton>
      </div>
      <div className="pp-al-body">
        <div className="pp-al-grid" role="group" aria-label="Alignment">
          {POS.map((row) =>
            POS.map((col) => (
              <button
                key={`${row}-${col}`}
                type="button"
                className={`pp-al-cell${cellActive(col, row) ? ' is-active' : ''}`}
                aria-label={`Align ${row === 'center' && col === 'center' ? 'center' : `${row === 'start' ? 'top' : row === 'end' ? 'bottom' : 'middle'} ${col === 'start' ? 'left' : col === 'end' ? 'right' : 'center'}`}`}
                aria-pressed={cellActive(col, row)}
                disabled={readOnly}
                onClick={() => pickCell(col, row)}
              >
                <span />
              </button>
            )),
          )}
        </div>
        <div className="pp-al-fields">
          {justify === 'space-between' ? (
            <div className="pp-num is-auto" title="Gap is automatic with space between">
              <span className="pp-num-label">
                <Ic.IcGap size={12} />
              </span>
              <span className="pp-num-input">Auto</span>
            </div>
          ) : (
            <NumberField label="Gap between items" icon={<Ic.IcGap size={12} />} value={L('gap')} min={0} onChange={num('gap')} disabled={readOnly} />
          )}
          <Select
            label="Distribution"
            value={justify}
            disabled={readOnly}
            options={[
              { value: 'start', label: 'Packed start' },
              { value: 'center', label: 'Packed center' },
              { value: 'end', label: 'Packed end' },
              { value: 'space-between', label: 'Space between' },
            ]}
            onChange={(v) => setL(() => ({ justify: v }))}
          />
          <Select
            label="Cross-axis alignment"
            value={align}
            disabled={readOnly}
            options={[
              { value: 'start', label: horizontal ? 'Top' : 'Left' },
              { value: 'center', label: 'Center' },
              { value: 'end', label: horizontal ? 'Bottom' : 'Right' },
              { value: 'stretch', label: 'Stretch' },
            ]}
            onChange={(v) => setL(() => ({ align: v }))}
          />
        </div>
      </div>
      {perSide ? (
        <div className="pp-grid2">
          <NumberField label="Padding top" icon="T" value={L('paddingTop')} min={0} onChange={num('paddingTop')} disabled={readOnly} />
          <NumberField label="Padding right" icon="R" value={L('paddingRight')} min={0} onChange={num('paddingRight')} disabled={readOnly} />
          <NumberField label="Padding bottom" icon="B" value={L('paddingBottom')} min={0} onChange={num('paddingBottom')} disabled={readOnly} />
          <div className="pp-with-btn">
            <NumberField label="Padding left" icon="L" value={L('paddingLeft')} min={0} onChange={num('paddingLeft')} disabled={readOnly} />
            <IconButton label="Uniform padding" active onClick={() => setPerSide(false)}>
              <Ic.IcPadding />
            </IconButton>
          </div>
        </div>
      ) : (
        <div className="pp-grid2">
          <NumberField
            label="Horizontal padding"
            icon="↔"
            value={mixedValue(nodes, (n) => (n.layout!.paddingLeft === n.layout!.paddingRight ? n.layout!.paddingLeft : NaN))}
            min={0}
            disabled={readOnly}
            onChange={(f, phase) => setL((l) => ({ paddingLeft: Math.max(0, r2(f(l.paddingLeft))), paddingRight: Math.max(0, r2(f(l.paddingLeft))) }), phase)}
          />
          <div className="pp-with-btn">
            <NumberField
              label="Vertical padding"
              icon="↕"
              value={mixedValue(nodes, (n) => (n.layout!.paddingTop === n.layout!.paddingBottom ? n.layout!.paddingTop : NaN))}
              min={0}
              disabled={readOnly}
              onChange={(f, phase) => setL((l) => ({ paddingTop: Math.max(0, r2(f(l.paddingTop))), paddingBottom: Math.max(0, r2(f(l.paddingTop))) }), phase)}
            />
            <IconButton label="Padding per side" onClick={() => setPerSide(true)}>
              <Ic.IcPadding />
            </IconButton>
          </div>
        </div>
      )}
    </Section>
  );
}

// ---------------- layer ----------------

const BLEND_MODES: { value: BlendMode; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'darken', label: 'Darken' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'color-burn', label: 'Color burn' },
  { value: 'lighten', label: 'Lighten' },
  { value: 'screen', label: 'Screen' },
  { value: 'color-dodge', label: 'Color dodge' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'soft-light', label: 'Soft light' },
  { value: 'hard-light', label: 'Hard light' },
  { value: 'difference', label: 'Difference' },
  { value: 'exclusion', label: 'Exclusion' },
  { value: 'hue', label: 'Hue' },
  { value: 'saturation', label: 'Saturation' },
  { value: 'color', label: 'Color' },
  { value: 'luminosity', label: 'Luminosity' },
];

export function LayerSection({ ctx }: { ctx: PanelContext }) {
  const { nodes, readOnly } = ctx;
  const visible = mixedValue(nodes, (n) => n.visible);
  return (
    <Section
      title="Layer"
      actions={
        <IconButton
          label={visible === false ? 'Show layer' : 'Hide layer'}
          disabled={readOnly}
          onClick={() => ctx.update(() => ({ visible: visible === false }))}
        >
          {visible === false ? <Ic.IcEyeOff /> : <Ic.IcEye />}
        </IconButton>
      }
    >
      <div className="pp-grid2">
        <Select label="Blend mode" value={mixedValue(nodes, (n) => n.blendMode)} options={BLEND_MODES} disabled={readOnly} onChange={(v) => ctx.update(() => ({ blendMode: v }))} />
        <NumberField
          label="Layer opacity"
          icon={<Ic.IcTarget size={12} />}
          value={mixedValue(nodes, (n) => n.opacity)}
          scale={100}
          precision={0}
          suffix="%"
          min={0}
          max={1}
          step={1}
          disabled={readOnly}
          onChange={(f, phase) => ctx.update((n) => ({ opacity: Math.round(f(n.opacity) * 1000) / 1000 }), phase)}
        />
      </div>
    </Section>
  );
}

// ---------------- strokes (width/align/dash/caps) ----------------

export function StrokeOptions({ ctx }: { ctx: PanelContext }) {
  const { nodes, readOnly } = ctx;
  if (!nodes.some((n) => n.strokes.length)) return null;
  const dash = mixedValue(nodes, (n) => n.strokeDash);
  const dashed = dash !== MIXED && dash.length > 0;
  return (
    <div className="pp-stroke-opts">
      <div className="pp-grid2">
        <NumberField label="Stroke width" icon="≡" value={mixedValue(nodes, (n) => n.strokeWidth)} min={0} onChange={numProp(ctx, 'strokeWidth')} disabled={readOnly} />
        <Select
          label="Stroke position"
          value={mixedValue(nodes, (n) => n.strokeAlign)}
          disabled={readOnly}
          options={[
            { value: 'inside', label: 'Inside' },
            { value: 'center', label: 'Center' },
            { value: 'outside', label: 'Outside' },
          ]}
          onChange={(v) => ctx.update(() => ({ strokeAlign: v }))}
        />
        <Select
          label="Stroke style"
          value={dash === MIXED ? MIXED : dashed ? 'dash' : 'solid'}
          disabled={readOnly}
          options={[
            { value: 'solid', label: 'Solid' },
            { value: 'dash', label: 'Dashed' },
          ]}
          onChange={(v) => ctx.update((n) => ({ strokeDash: v === 'dash' ? [Math.max(2, n.strokeWidth * 2), Math.max(2, n.strokeWidth * 2)] : [] }))}
        />
        {dashed ? (
          <div className="pp-grid2 pp-tight">
            <NumberField
              label="Dash length"
              icon="—"
              value={mixedValue(nodes, (n) => n.strokeDash[0] ?? 0)}
              min={0}
              disabled={readOnly}
              onChange={(f, phase) => ctx.update((n) => ({ strokeDash: [Math.max(0, r2(f(n.strokeDash[0] ?? 0))), n.strokeDash[1] ?? n.strokeDash[0] ?? 0] }), phase)}
            />
            <NumberField
              label="Gap length"
              icon="␣"
              value={mixedValue(nodes, (n) => n.strokeDash[1] ?? n.strokeDash[0] ?? 0)}
              min={0}
              disabled={readOnly}
              onChange={(f, phase) => ctx.update((n) => ({ strokeDash: [n.strokeDash[0] ?? 0, Math.max(0, r2(f(n.strokeDash[1] ?? n.strokeDash[0] ?? 0)))] }), phase)}
            />
          </div>
        ) : (
          <span />
        )}
        <Select
          label="Stroke caps"
          value={mixedValue(nodes, (n) => n.strokeCap)}
          disabled={readOnly}
          options={[
            { value: 'butt', label: 'Cap: none' },
            { value: 'round', label: 'Cap: round' },
            { value: 'square', label: 'Cap: square' },
          ]}
          onChange={(v) => ctx.update(() => ({ strokeCap: v }))}
        />
        <Select
          label="Stroke joins"
          value={mixedValue(nodes, (n) => n.strokeJoin)}
          disabled={readOnly}
          options={[
            { value: 'miter', label: 'Join: miter' },
            { value: 'round', label: 'Join: round' },
            { value: 'bevel', label: 'Join: bevel' },
          ]}
          onChange={(v) => ctx.update(() => ({ strokeJoin: v }))}
        />
        {nodes.every((n) => n.type === 'line') && (
          <>
            <Select
              label="Start point"
              value={mixedValue(nodes, (n) => n.arrowStart ?? 'none')}
              disabled={readOnly}
              options={[
                { value: 'none', label: 'Start: none' },
                { value: 'arrow', label: 'Start: arrow' },
              ]}
              onChange={(v) => ctx.update(() => ({ arrowStart: v }))}
            />
            <Select
              label="End point"
              value={mixedValue(nodes, (n) => n.arrowEnd ?? 'none')}
              disabled={readOnly}
              options={[
                { value: 'none', label: 'End: none' },
                { value: 'arrow', label: 'End: arrow' },
              ]}
              onChange={(v) => ctx.update(() => ({ arrowEnd: v }))}
            />
          </>
        )}
      </div>
    </div>
  );
}

// ---------------- text ----------------

export const BUNDLED_FONTS = [
  'Inter',
  'system-ui',
  'Arial',
  'Helvetica',
  'Segoe UI',
  'Roboto',
  'Verdana',
  'Tahoma',
  'Trebuchet MS',
  'Georgia',
  'Times New Roman',
  'Garamond',
  'Courier New',
  'Consolas',
  'monospace',
  'serif',
  'sans-serif',
];

const WEIGHTS = [
  { value: '100', label: 'Thin' },
  { value: '200', label: 'Extra light' },
  { value: '300', label: 'Light' },
  { value: '400', label: 'Regular' },
  { value: '500', label: 'Medium' },
  { value: '600', label: 'Semi bold' },
  { value: '700', label: 'Bold' },
  { value: '800', label: 'Extra bold' },
  { value: '900', label: 'Black' },
] as const;

let localFontsCache: string[] | null = null;

function fontAvailable(f: string): boolean {
  if (f === 'Inter' || ['system-ui', 'monospace', 'serif', 'sans-serif'].includes(f)) return true;
  try {
    return document.fonts.check(`12px "${f}"`);
  } catch {
    return true;
  }
}

export function TextSection({ ctx }: { ctx: PanelContext }) {
  const { nodes, doc, readOnly } = ctx;
  const [localFonts, setLocalFonts] = useState<string[] | null>(localFontsCache);
  const [stylesAnchor, setStylesAnchor] = useState<HTMLElement | null>(null);
  if (!nodes.length || !nodes.every((n) => n.type === 'text')) return null;
  const T = <K extends keyof TextStyleProps>(k: K): Mixed<TextStyleProps[K]> =>
    mixedValue(nodes, (n) => ({ ...DEFAULT_TEXT_STYLE, ...n.textStyle })[k]);
  const setT = (fn: (s: TextStyleProps) => Partial<TextStyleProps>, phase: 'start' | 'continue' = 'start') =>
    ctx.update((n) => {
      const s = { ...DEFAULT_TEXT_STYLE, ...n.textStyle };
      return { textStyle: { ...s, ...fn(s) }, textStyleId: null };
    }, phase);
  const link = mixedValue(nodes, (n) => n.textStyleId ?? null);
  const linked = link !== MIXED && link ? getStyle(doc, link) : undefined;
  const family = T('fontFamily');
  const fonts = [...new Set([...BUNDLED_FONTS.filter(fontAvailable), ...(localFonts ?? [])])];
  const queryLocalFonts = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;

  return (
    <Section
      title="Text"
      actions={
        <IconButton label="Text styles" disabled={readOnly} onClick={(e) => setStylesAnchor(stylesAnchor ? null : e.currentTarget)}>
          <Ic.IcStyles />
        </IconButton>
      }
    >
      {linked && (
        <div className="pp-row pp-linked">
          <button type="button" className="pp-style-row is-linked" onClick={(e) => setStylesAnchor(e.currentTarget)}>
            <StyleChip style={linked} />
            <span>{linked.name}</span>
          </button>
          <IconButton
            label="Detach text style"
            disabled={readOnly}
            onClick={() => {
              doc.stopCapturing();
              detachStyle(doc, nodes.map((n) => n.id), 'text');
            }}
          >
            <Ic.IcDetach />
          </IconButton>
        </div>
      )}
      <div className="pp-font-row">
        <input
          className="pp-text pp-font"
          list="pp-font-list"
          aria-label="Font family"
          title="Font family"
          value={family === MIXED ? '' : family}
          placeholder={family === MIXED ? 'Mixed' : ''}
          disabled={readOnly}
          onChange={(e) => {
            const v = e.target.value;
            if (fonts.includes(v)) setT(() => ({ fontFamily: v }));
          }}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== family) setT(() => ({ fontFamily: v }));
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <datalist id="pp-font-list">
          {fonts.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
        {queryLocalFonts && !localFonts && (
          <button
            type="button"
            className="pp-btn"
            title="List fonts installed on this computer"
            onClick={async () => {
              try {
                const list = await queryLocalFonts();
                localFontsCache = [...new Set(list.map((f) => f.family))].sort();
                setLocalFonts(localFontsCache);
              } catch {
                setLocalFonts([]);
              }
            }}
          >
            Local fonts
          </button>
        )}
      </div>
      <div className="pp-grid2">
        <Select
          label="Font weight"
          value={(() => {
            const w = T('fontWeight');
            return w === MIXED ? MIXED : (String(Math.round(w / 100) * 100) as (typeof WEIGHTS)[number]['value']);
          })()}
          options={WEIGHTS}
          disabled={readOnly}
          onChange={(v) => setT(() => ({ fontWeight: Number(v) }))}
        />
        <NumberField label="Font size" icon="Aa" value={T('fontSize')} min={1} max={2000} disabled={readOnly} onChange={(f, ph) => setT((s) => ({ fontSize: Math.max(1, r2(f(s.fontSize))) }), ph)} />
        <LineHeightField value={T('lineHeight')} disabled={readOnly} onChange={(f, ph) => setT((s) => ({ lineHeight: Math.max(0, r2(f(s.lineHeight || s.fontSize * 1.2))) }), ph)} onAuto={() => setT(() => ({ lineHeight: 0 }))} />
        <NumberField label="Letter spacing" icon="|A|" value={T('letterSpacing')} step={0.1} disabled={readOnly} onChange={(f, ph) => setT((s) => ({ letterSpacing: r2(f(s.letterSpacing)) }), ph)} />
      </div>
      <div className="pp-row">
        <Segmented
          label="Text align"
          value={T('textAlign')}
          disabled={readOnly}
          options={[
            { value: 'left', label: 'Text align left', icon: <Ic.IcTextLeft /> },
            { value: 'center', label: 'Text align center', icon: <Ic.IcTextCenter /> },
            { value: 'right', label: 'Text align right', icon: <Ic.IcTextRight /> },
            { value: 'justify', label: 'Text justify', icon: <Ic.IcTextJustify /> },
          ]}
          onChange={(v) => setT(() => ({ textAlign: v }))}
        />
        <Segmented
          label="Vertical align"
          value={T('verticalAlign')}
          disabled={readOnly}
          options={[
            { value: 'top', label: 'Align top', icon: <Ic.IcVTop /> },
            { value: 'middle', label: 'Align middle', icon: <Ic.IcVMiddle /> },
            { value: 'bottom', label: 'Align bottom', icon: <Ic.IcVBottom /> },
          ]}
          onChange={(v) => setT(() => ({ verticalAlign: v }))}
        />
      </div>
      <div className="pp-row">
        <Segmented
          label="Decoration"
          value={T('textDecoration')}
          disabled={readOnly}
          options={[
            { value: 'none', label: 'No decoration', icon: <span className="pp-glyph">—</span> },
            { value: 'underline', label: 'Underline', icon: <span className="pp-glyph" style={{ textDecoration: 'underline' }}>U</span> },
            { value: 'strikethrough', label: 'Strikethrough', icon: <span className="pp-glyph" style={{ textDecoration: 'line-through' }}>S</span> },
          ]}
          onChange={(v) => setT(() => ({ textDecoration: v }))}
        />
        <IconButton label="Italic" active={T('italic') === true} disabled={readOnly} onClick={() => setT((s) => ({ italic: !s.italic }))}>
          <span className="pp-glyph" style={{ fontStyle: 'italic', fontFamily: 'Georgia, serif' }}>I</span>
        </IconButton>
      </div>
      <div className="pp-grid2">
        <Select
          label="Letter case"
          value={T('textCase')}
          disabled={readOnly}
          options={[
            { value: 'none', label: 'Case: as typed' },
            { value: 'upper', label: 'UPPERCASE' },
            { value: 'lower', label: 'lowercase' },
            { value: 'title', label: 'Title Case' },
          ]}
          onChange={(v) => setT(() => ({ textCase: v }))}
        />
        <Select
          label="Resizing"
          value={mixedValue(nodes, (n) => n.textAutoResize ?? 'width')}
          disabled={readOnly}
          options={[
            { value: 'width', label: 'Auto width' },
            { value: 'height', label: 'Auto height' },
            { value: 'none', label: 'Fixed size' },
          ]}
          onChange={(v) => ctx.update(() => ({ textAutoResize: v }))}
        />
      </div>
      {stylesAnchor && (
        <Popover anchor={stylesAnchor} title="Text styles" onClose={() => setStylesAnchor(null)}>
          <StylePicker
            ctx={ctx}
            kind="text"
            canCreate={nodes.length === 1}
            onPick={(s) => {
              doc.stopCapturing();
              applyStyle(doc, nodes.map((n) => n.id), 'text', s.id);
              setStylesAnchor(null);
            }}
            onCreate={(name) => {
              doc.stopCapturing();
              createStyleFromNode(doc, nodes[0].id, 'text', name);
              setStylesAnchor(null);
            }}
          />
        </Popover>
      )}
    </Section>
  );
}

function LineHeightField({
  value,
  onChange,
  onAuto,
  disabled,
}: {
  value: Mixed<number>;
  onChange: NumberChange;
  onAuto: () => void;
  disabled?: boolean;
}) {
  if (value === 0) {
    return (
      <button type="button" className="pp-num is-auto pp-num-button" disabled={disabled} aria-label="Line height: auto. Click to set a value" title="Line height" onClick={() => onChange((c) => Math.round(c), 'start')}>
        <span className="pp-num-label">↕</span>
        <span className="pp-num-input">Auto</span>
      </button>
    );
  }
  return (
    <div className="pp-with-btn">
      <NumberField label="Line height" icon="↕" value={value} min={0} disabled={disabled} onChange={onChange} />
      <IconButton label="Auto line height" disabled={disabled} onClick={onAuto}>
        <span className="pp-glyph">A</span>
      </IconButton>
    </div>
  );
}

// ---------------- effects ----------------

const EFFECT_TYPES: { value: Effect['type']; label: string }[] = [
  { value: 'drop-shadow', label: 'Drop shadow' },
  { value: 'inner-shadow', label: 'Inner shadow' },
  { value: 'layer-blur', label: 'Layer blur' },
  { value: 'background-blur', label: 'Background blur' },
];

export function EffectsSection({ ctx }: { ctx: PanelContext }) {
  const { nodes, doc, readOnly } = ctx;
  const [open, setOpen] = useState<number | null>(null);
  const [colorAnchor, setColorAnchor] = useState<{ index: number; el: HTMLElement } | null>(null);
  const [stylesAnchor, setStylesAnchor] = useState<HTMLElement | null>(null);
  const effects = mixedValue(nodes, (n) => n.effects);
  const link = mixedValue(nodes, (n) => n.effectStyleId ?? null);
  const linked = link !== MIXED && link ? getStyle(doc, link) : undefined;
  const setEffects = (fn: (e: Effect[]) => Effect[], phase: 'start' | 'continue' = 'start') =>
    ctx.update((n) => ({ effects: fn(n.effects), [STYLE_LINK_KEY.effect]: null }), phase);
  const add = () => {
    if (effects === MIXED) setEffects(() => [dropShadow()]);
    else setEffects((e) => [...e, dropShadow()]);
    setOpen(effects === MIXED ? 0 : effects.length);
  };
  const actions = (
    <>
      <IconButton label="Effect styles" disabled={readOnly} onClick={(e) => setStylesAnchor(stylesAnchor ? null : e.currentTarget)}>
        <Ic.IcStyles />
      </IconButton>
      <IconButton label="Add effect" disabled={readOnly} onClick={add}>
        <Ic.IcPlus />
      </IconButton>
    </>
  );
  const stylesPopover = stylesAnchor && (
    <Popover anchor={stylesAnchor} title="Effect styles" onClose={() => setStylesAnchor(null)}>
      <StylePicker
        ctx={ctx}
        kind="effect"
        canCreate={nodes.length === 1 && effects !== MIXED && effects.length > 0}
        onPick={(s) => {
          doc.stopCapturing();
          applyStyle(doc, nodes.map((n) => n.id), 'effect', s.id);
          setStylesAnchor(null);
        }}
        onCreate={(name) => {
          doc.stopCapturing();
          createStyleFromNode(doc, nodes[0].id, 'effect', name);
          setStylesAnchor(null);
        }}
      />
    </Popover>
  );
  if (effects === MIXED) {
    return (
      <Section title="Effects" actions={actions}>
        <div className="pp-hint">Mixed effects. Click + to replace them.</div>
        {stylesPopover}
      </Section>
    );
  }
  if (linked) {
    return (
      <Section title="Effects" actions={actions}>
        <div className="pp-row pp-linked">
          <button type="button" className="pp-style-row is-linked" onClick={(e) => setStylesAnchor(e.currentTarget)}>
            <StyleChip style={linked} />
            <span>{linked.name}</span>
          </button>
          <IconButton
            label="Detach effect style"
            disabled={readOnly}
            onClick={() => {
              doc.stopCapturing();
              detachStyle(doc, nodes.map((n) => n.id), 'effect');
            }}
          >
            <Ic.IcDetach />
          </IconButton>
        </div>
        {stylesPopover}
      </Section>
    );
  }
  const setOne = (i: number, patch: (e: Effect) => Partial<Effect>, phase: 'start' | 'continue' = 'start') =>
    setEffects((es) => es.map((e, j) => (j === i ? { ...e, ...patch(e) } : e)), phase);
  const editColor = colorAnchor ? effects[colorAnchor.index] : undefined;
  return (
    <Section title="Effects" actions={actions} empty={!effects.length && !stylesPopover}>
      {effects.map((e, i) => {
        const shadow = e.type === 'drop-shadow' || e.type === 'inner-shadow';
        return (
          <div key={i} className={`pp-effect${e.visible === false ? ' is-hidden' : ''}`}>
            <div className="pp-effect-row">
              <IconButton label={open === i ? 'Collapse effect settings' : 'Effect settings'} active={open === i} onClick={() => setOpen(open === i ? null : i)}>
                <Ic.IcChevron style={{ transform: open === i ? 'none' : 'rotate(-90deg)' }} />
              </IconButton>
              <Select label="Effect type" value={e.type} options={EFFECT_TYPES} disabled={readOnly} onChange={(t) => setOne(i, () => ({ type: t }))} />
              <IconButton label={e.visible === false ? 'Show effect' : 'Hide effect'} disabled={readOnly} onClick={() => setOne(i, (x) => ({ visible: x.visible === false }))}>
                {e.visible === false ? <Ic.IcEyeOff /> : <Ic.IcEye />}
              </IconButton>
              <IconButton
                label="Remove effect"
                disabled={readOnly}
                onClick={() => {
                  setOpen(null);
                  setEffects((es) => es.filter((_, j) => j !== i));
                }}
              >
                <Ic.IcMinus />
              </IconButton>
            </div>
            {open === i && (
              <div className="pp-grid2 pp-effect-body">
                {shadow && (
                  <>
                    <NumberField label="Shadow X offset" icon="X" value={e.x} disabled={readOnly} onChange={(f, ph) => setOne(i, (x) => ({ x: r2(f(x.x)) }), ph)} />
                    <NumberField label="Shadow Y offset" icon="Y" value={e.y} disabled={readOnly} onChange={(f, ph) => setOne(i, (x) => ({ y: r2(f(x.y)) }), ph)} />
                  </>
                )}
                <NumberField label="Blur" icon="◌" value={e.blur} min={0} disabled={readOnly} onChange={(f, ph) => setOne(i, (x) => ({ blur: Math.max(0, r2(f(x.blur))) }), ph)} />
                {shadow && (
                  <>
                    <NumberField label="Spread" icon="⤧" value={e.spread} disabled={readOnly} onChange={(f, ph) => setOne(i, (x) => ({ spread: r2(f(x.spread)) }), ph)} />
                    <button
                      type="button"
                      className="pp-color-btn pp-span2"
                      aria-label="Shadow color"
                      aria-haspopup="dialog"
                      disabled={readOnly}
                      onClick={(ev) => setColorAnchor({ index: i, el: ev.currentTarget })}
                    >
                      <Swatch paint={{ type: 'solid', color: e.color, opacity: e.opacity, visible: true }} small />
                      <span>{e.color.slice(1).toUpperCase()}</span>
                      <span className="pp-muted">{Math.round(e.opacity * 100)}%</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
      {colorAnchor && editColor && (
        <Popover anchor={colorAnchor.el} title="Shadow color" onClose={() => setColorAnchor(null)}>
          <ColorPicker hex={editColor.color} alpha={editColor.opacity} doc={doc} onChange={(hex, a, ph) => setOne(colorAnchor.index, () => ({ color: hex, opacity: a }), ph)} />
        </Popover>
      )}
      {stylesPopover}
    </Section>
  );
}

// ---------------- page ----------------

export function PageBackground({ pageId }: { pageId: string }) {
  const doc = useEditor((s) => s.doc)!;
  const readOnly = useEditor((s) => s.readOnly);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const page = doc.getNode(pageId);
  if (!page) return null;
  const bg = page.backgroundColor ?? '#f5f5f5';
  const set = (hex: string, phase: 'start' | 'continue') => {
    if (readOnly) return;
    if (phase === 'start') doc.stopCapturing();
    doc.updateNode(pageId, { backgroundColor: hex });
  };
  return (
    <Section title="Page">
      <button type="button" className="pp-color-btn" aria-label="Page background color" aria-haspopup="dialog" disabled={readOnly} onClick={(e) => setAnchor(e.currentTarget)}>
        <Swatch paint={{ type: 'solid', color: bg, opacity: 1, visible: true }} small />
        <span>{bg.slice(1).toUpperCase()}</span>
        <span className="pp-muted">Background</span>
      </button>
      {anchor && (
        <Popover anchor={anchor} title="Page background" onClose={() => setAnchor(null)}>
          <ColorPicker hex={bg} alpha={1} doc={doc} onChange={(hex, _a, ph) => set(hex, ph)} />
        </Popover>
      )}
    </Section>
  );
}
