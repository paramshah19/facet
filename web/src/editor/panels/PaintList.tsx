// Fill / stroke paint stacks with add, remove, reorder, visibility, opacity, editor popover and
// shared color styles.
import { useRef, useState } from 'react';
import { solid, type Paint, type SceneNode, type SharedStyle } from '@facet/shared';
import { IconButton, NumberField, Section, TextField } from './controls';
import { MIXED, type PanelContext, mixedValue } from './hooks';
import { IcDetach, IcEye, IcEyeOff, IcMinus, IcPlus, IcStyles } from './icons';
import { PaintEditor, paintCss } from './PaintEditor';
import { Popover } from './Popover';
import { parseHex } from './color';
import { STYLE_LINK_KEY, applyStyle, createStyleFromNode, detachStyle, getStyle, listStyles } from './styles';

const TYPE_LABEL: Record<Paint['type'], string> = {
  solid: 'Solid',
  linear: 'Linear',
  radial: 'Radial',
  angular: 'Angular',
  image: 'Image',
};

export function Swatch({ paint, small }: { paint: Paint; small?: boolean }) {
  return (
    <span className={`pp-swatch${small ? ' is-small' : ''}`} aria-hidden="true">
      <span className="pp-swatch-checker" />
      <span className="pp-swatch-fill" style={{ background: paintCss(paint) }} />
    </span>
  );
}

export function StylePicker({
  ctx,
  kind,
  onPick,
  onCreate,
  canCreate,
}: {
  ctx: PanelContext;
  kind: SharedStyle['kind'];
  onPick: (s: SharedStyle) => void;
  onCreate: (name: string) => void;
  canCreate: boolean;
}) {
  const styles = listStyles(ctx.doc, kind);
  const [name, setName] = useState('');
  return (
    <div className="pp-style-picker">
      {styles.length === 0 && <div className="pp-hint">No {kind === 'fill' ? 'color' : kind} styles yet.</div>}
      {styles.map((s) => (
        <button key={s.id} type="button" className="pp-style-row" onClick={() => onPick(s)}>
          <StyleChip style={s} />
          <span>{s.name}</span>
        </button>
      ))}
      {canCreate && !ctx.readOnly && (
        <form
          className="pp-row pp-style-create"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) {
              onCreate(name.trim());
              setName('');
            }
          }}
        >
          <input
            className="pp-text"
            aria-label="New style name"
            placeholder="New style name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <button type="submit" className="pp-btn" disabled={!name.trim()}>
            Create
          </button>
        </form>
      )}
    </div>
  );
}

export function StyleChip({ style }: { style: SharedStyle }) {
  if (style.kind === 'fill') {
    const p = style.fills?.[style.fills.length - 1];
    return p ? <Swatch paint={p} small /> : <span className="pp-chip" />;
  }
  if (style.kind === 'text') return <span className="pp-chip pp-chip-text">Ag</span>;
  return <span className="pp-chip pp-chip-effect" />;
}

export function PaintList({ ctx, prop, title }: { ctx: PanelContext; prop: 'fills' | 'strokes'; title: string }) {
  const { nodes, doc, readOnly } = ctx;
  const target = prop === 'fills' ? 'fill' : 'stroke';
  const linkKey = STYLE_LINK_KEY[target];
  const value = mixedValue(nodes, (n) => n[prop]);
  const link = mixedValue(nodes, (n) => (n[linkKey] as string | null | undefined) ?? null);
  const linked = link !== MIXED && link ? getStyle(doc, link) : undefined;
  const [editing, setEditing] = useState<{ index: number; anchor: HTMLElement } | null>(null);
  const [stylesAnchor, setStylesAnchor] = useState<HTMLElement | null>(null);
  const dragFrom = useRef<number | null>(null);

  /** Writes paints; any direct edit detaches a linked style. */
  const setPaints = (fn: (paints: Paint[], n: SceneNode) => Paint[], phase: 'start' | 'continue' = 'start') =>
    ctx.update((n) => ({ [prop]: fn(n[prop], n), [linkKey]: null }) as Partial<SceneNode>, phase);

  const add = () => {
    const color = prop === 'fills' ? (nodes[0]?.type === 'text' ? '#000000' : '#d9d9d9') : '#000000';
    if (value === MIXED) setPaints(() => [solid(color)]);
    else setPaints((ps) => [...ps, solid(color)]);
  };

  const styleKind = 'fill' as const;
  const pickStyle = (s: SharedStyle) => {
    doc.stopCapturing();
    applyStyle(doc, nodes.map((n) => n.id), target, s.id);
    setStylesAnchor(null);
  };

  const header = (
    <>
      <IconButton
        label={`${title} styles`}
        disabled={readOnly}
        onClick={(e) => setStylesAnchor(stylesAnchor ? null : e.currentTarget)}
      >
        <IcStyles />
      </IconButton>
      <IconButton label={`Add ${title.toLowerCase()}`} disabled={readOnly} onClick={add}>
        <IcPlus />
      </IconButton>
    </>
  );

  const stylesPopover = stylesAnchor && (
    <Popover anchor={stylesAnchor} title={`${title} styles`} onClose={() => setStylesAnchor(null)}>
      <StylePicker
        ctx={ctx}
        kind={styleKind}
        onPick={pickStyle}
        canCreate={nodes.length === 1 && value !== MIXED}
        onCreate={(name) => {
          doc.stopCapturing();
          createStyleFromNode(doc, nodes[0].id, target, name);
          setStylesAnchor(null);
        }}
      />
    </Popover>
  );

  if (value === MIXED) {
    return (
      <Section title={title} actions={header}>
        <div className="pp-hint">Mixed {title.toLowerCase()}s. Click + to replace them.</div>
        {stylesPopover}
      </Section>
    );
  }

  if (linked) {
    return (
      <Section title={title} actions={header}>
        <div className="pp-row pp-linked">
          <button type="button" className="pp-style-row is-linked" onClick={(e) => setStylesAnchor(e.currentTarget)} title="Change style">
            <StyleChip style={linked} />
            <span>{linked.name}</span>
          </button>
          <IconButton
            label="Detach style"
            disabled={readOnly}
            onClick={() => {
              doc.stopCapturing();
              detachStyle(doc, nodes.map((n) => n.id), target);
            }}
          >
            <IcDetach />
          </IconButton>
        </div>
        {stylesPopover}
      </Section>
    );
  }

  const paints = value;
  // top of the list = frontmost paint = last array element
  const order = paints.map((_, i) => i).reverse();
  const editPaint = editing ? paints[editing.index] : undefined;

  return (
    <Section title={title} actions={header} empty={paints.length === 0 && !stylesPopover}>
      {order.map((i) => {
        const p = paints[i];
        return (
          <div
            key={i}
            className={`pp-paint-row${p.visible === false ? ' is-hidden' : ''}`}
            draggable={!readOnly}
            onDragStart={(e) => {
              dragFrom.current = i;
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (dragFrom.current !== null) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const from = dragFrom.current;
              dragFrom.current = null;
              if (from === null || from === i) return;
              setPaints((ps) => {
                const next = [...ps];
                const [m] = next.splice(from, 1);
                next.splice(i, 0, m);
                return next;
              });
            }}
            onKeyDown={(e) => {
              if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
              e.preventDefault();
              // visual "up" = towards the front = higher array index
              const to = e.key === 'ArrowUp' ? i + 1 : i - 1;
              if (to < 0 || to >= paints.length) return;
              setPaints((ps) => {
                const next = [...ps];
                [next[i], next[to]] = [next[to], next[i]];
                return next;
              });
            }}
          >
            <button
              type="button"
              className="pp-swatch-btn-wrap"
              aria-label={`Edit ${title.toLowerCase()} ${paints.length - i} (${TYPE_LABEL[p.type]})`}
              aria-haspopup="dialog"
              onClick={(e) => setEditing(editing?.index === i ? null : { index: i, anchor: e.currentTarget })}
            >
              <Swatch paint={p} />
            </button>
            {p.type === 'solid' ? (
              <TextField
                className="pp-hex"
                label={`${title} color hex`}
                value={p.color.slice(1).toUpperCase()}
                disabled={readOnly}
                onCommit={(t) => {
                  const parsed = parseHex(t);
                  if (!parsed) return;
                  setPaints((ps) =>
                    ps.map((q, j) => (j === i && q.type === 'solid' ? { ...q, color: parsed.hex, opacity: parsed.alpha ?? q.opacity } : q)),
                  );
                }}
              />
            ) : (
              <button
                type="button"
                className="pp-paint-name"
                onClick={(e) => setEditing({ index: i, anchor: e.currentTarget })}
                aria-label={`Edit ${TYPE_LABEL[p.type]} paint`}
              >
                {TYPE_LABEL[p.type]}
              </button>
            )}
            <NumberField
              className="pp-opacity"
              label={`${title} opacity`}
              value={p.opacity}
              scale={100}
              precision={0}
              suffix="%"
              min={0}
              max={1}
              disabled={readOnly}
              onChange={(f, phase) => setPaints((ps) => ps.map((q, j) => (j === i ? { ...q, opacity: f(q.opacity) } : q)), phase)}
            />
            <IconButton
              label={p.visible === false ? `Show ${title.toLowerCase()}` : `Hide ${title.toLowerCase()}`}
              disabled={readOnly}
              onClick={() => setPaints((ps) => ps.map((q, j) => (j === i ? { ...q, visible: q.visible === false } : q)))}
            >
              {p.visible === false ? <IcEyeOff /> : <IcEye />}
            </IconButton>
            <IconButton
              label={`Remove ${title.toLowerCase()}`}
              disabled={readOnly}
              onClick={() => {
                setEditing(null);
                setPaints((ps) => ps.filter((_, j) => j !== i));
              }}
            >
              <IcMinus />
            </IconButton>
          </div>
        );
      })}
      {editing && editPaint && (
        <Popover anchor={editing.anchor} title={title} onClose={() => setEditing(null)}>
          <PaintEditor
            paint={editPaint}
            doc={doc}
            allowImage
            styles={listStyles(doc, 'fill')}
            onPickStyle={(s) => {
              pickStyle(s);
              setEditing(null);
            }}
            onChange={(np, phase) => setPaints((ps) => ps.map((q, j) => (j === editing.index ? np : q)), phase)}
          />
        </Popover>
      )}
      {stylesPopover}
    </Section>
  );
}
