// Dark contextual toolbar floating above the selection. Every control writes through FacetDoc in one undo step.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { solid, type FacetDoc, type SceneNode, type BoardShapeType } from '@facet/shared';
import { useAuth } from '../../app/auth';
import { alignSelection, distributeSelection } from '../../editor/engine/actions';
import { useEditor } from '../../editor/state/store';
import { useDocVersion } from '../../editor/ui/hooks';
import {
  CapGlyph,
  IconAa,
  IconAlign,
  IconAuthor,
  IconBold,
  IconEyeOff,
  IconEyeOpen,
  IconFit,
  IconLineCurved,
  IconLineDash,
  IconLineDashed,
  IconLineElbow,
  IconLineStraight,
  IconLink,
  IconList,
  IconLock,
  IconRename,
  IconShapeSwap,
  IconStrike,
  IconStrokeStyle,
  IconText,
  IconUnlock,
  ShapeGlyph,
  SHAPE_LABELS,
  ALL_SHAPES,
} from './icons';
import {
  FONT_FAMILIES,
  FONT_SIZES,
  PALETTE,
  STICKY_COLORS,
  STROKE_WEIGHTS,
  dashFor,
  firstSolid,
  isBulleted,
  normalizeLink,
  sizeLabel,
  strokeStyleOf,
  toScreenRect,
  toggleBullets,
  toolbarKindOf,
  toolbarPosition,
  withColor,
  worldBounds,
} from './logic';
import { Drop, MenuList, Swatches, Tip } from './primitives';
import { IconChevronDown } from './icons';

type Patch = Partial<SceneNode>;

/** One undo step: applies `fn(node)` to every id. */
export function editNodes(doc: FacetDoc, ids: readonly string[], fn: (n: SceneNode) => Patch): void {
  doc.stopCapturing();
  doc.transact(() => {
    for (const id of ids) {
      const n = doc.getNode(id);
      if (n) doc.updateNode(id, fn(n));
    }
  });
  doc.stopCapturing();
}

const textStyleOf = (n: SceneNode) => n.textStyle;
const isBold = (n: SceneNode) => (n.textStyle?.fontWeight ?? 400) >= 600;
const hasText = (n: SceneNode) => n.type === 'shape' || n.type === 'sticky' || n.type === 'text' || n.type === 'connector';

function Swatch({ hex }: { hex: string | null }) {
  return <span className="jam-swatch" style={{ background: hex ?? 'transparent' }} />;
}

function Caret() {
  return <IconChevronDown size={10} />;
}

function Divider() {
  return <span className="jam-tdiv" role="separator" aria-orientation="vertical" />;
}

function Toggle({ label, on, onClick, children, kbd }: { label: string; on?: boolean; onClick: () => void; children: ReactNode; kbd?: string }) {
  return (
    <Tip label={label} kbd={kbd} side="top">
      <button type="button" className="jam-tbtn" aria-label={label} aria-pressed={on} data-on={on || undefined} onClick={onClick}>
        {children}
      </button>
    </Tip>
  );
}

function TextInputPop({ label, initial, placeholder, apply, close, remove }: { label: string; initial: string; placeholder?: string; apply: (v: string) => boolean | void; close: () => void; remove?: () => void }) {
  const [v, setV] = useState(initial);
  const [bad, setBad] = useState(false);
  const submit = () => {
    if (apply(v) === false) setBad(true);
    else close();
  };
  return (
    <form
      className="jam-inpop"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        autoFocus
        aria-label={label}
        aria-invalid={bad}
        value={v}
        placeholder={placeholder}
        onChange={(e) => {
          setV(e.target.value);
          setBad(false);
        }}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <button type="submit" className="jam-pill-btn">
        Apply
      </button>
      {remove && (
        <button
          type="button"
          className="jam-pill-btn jam-pill-btn--ghost"
          onClick={() => {
            remove();
            close();
          }}
        >
          Remove
        </button>
      )}
    </form>
  );
}

// ---------- shared control groups ----------

function FillColor({ doc, ids, nodes, palette = 'fill' }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[]; palette?: 'fill' | 'sticky' }) {
  const cur = firstSolid(nodes[0]?.fills);
  return (
    <Drop
      label={palette === 'sticky' ? 'Sticky colour' : 'Fill colour'}
      trigger={
        <>
          <Swatch hex={cur} />
          <Caret />
        </>
      }
      render={(close) => (
        <Swatches
          rows={palette === 'sticky' ? [STICKY_COLORS] : PALETTE}
          value={cur}
          onPick={(hex) => {
            editNodes(doc, ids, (n) => ({ fills: withColor(n.fills, hex) }));
            close();
          }}
        />
      )}
    />
  );
}

function FontControls({ doc, ids, nodes }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[] }) {
  const ts = textStyleOf(nodes[0]);
  const setTs = (p: Partial<NonNullable<SceneNode['textStyle']>>) =>
    editNodes(doc, ids, (n) => (n.textStyle ? { textStyle: { ...n.textStyle, ...p } } : {}));
  return (
    <>
      <Drop
        label="Font"
        trigger={
          <>
            <IconAa size={20} />
            <Caret />
          </>
        }
        render={(close) => (
          <MenuList
            onDone={close}
            items={FONT_FAMILIES.map((f) => ({ label: f.label, active: ts?.fontFamily === f.family, onSelect: () => setTs({ fontFamily: f.family }) }))}
          />
        )}
      />
      <Divider />
      <Drop
        label="Text size"
        className="jam-size"
        trigger={
          <>
            <span className="jam-size-label">{sizeLabel(ts?.fontSize)}</span>
            <Caret />
          </>
        }
        render={(close) => (
          <MenuList
            onDone={close}
            items={FONT_SIZES.map((f) => ({ label: f.label, active: ts?.fontSize === f.size, kbd: `${f.size}`, onSelect: () => setTs({ fontSize: f.size }) }))}
          />
        )}
      />
      <Divider />
      <Toggle label="Bold" kbd="Ctrl+B" on={nodes.every(isBold)} onClick={() => setTs({ fontWeight: nodes.every(isBold) ? 400 : 700 })}>
        <IconBold size={20} />
      </Toggle>
      <Toggle label="Strikethrough" on={nodes.every((n) => n.textStyle?.textDecoration === 'strikethrough')} onClick={() => setTs({ textDecoration: nodes.every((n) => n.textStyle?.textDecoration === 'strikethrough') ? 'none' : 'strikethrough' })}>
        <IconStrike size={20} />
      </Toggle>
      <LinkControl doc={doc} ids={ids} nodes={nodes} />
      <Toggle
        label="Bulleted list"
        on={nodes.every((n) => isBulleted(n.characters ?? ''))}
        onClick={() => {
          const allOn = nodes.every((n) => isBulleted(n.characters ?? ''));
          editNodes(doc, ids, (n) => ({ characters: allOn ? toggleBullets(n.characters ?? '') : isBulleted(n.characters ?? '') ? n.characters : toggleBullets(n.characters ?? '') }));
        }}
      >
        <IconList size={20} />
      </Toggle>
    </>
  );
}

function LinkControl({ doc, ids, nodes }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[] }) {
  const cur = (nodes[0] as SceneNode & { link?: string }).link ?? '';
  return (
    <Drop
      label="Link"
      popClass="jam-pop--wide"
      trigger={<IconLink size={20} />}
      render={(close) => (
        <TextInputPop
          label="Link URL"
          initial={cur}
          placeholder="Paste a link"
          close={close}
          apply={(v) => {
            const url = normalizeLink(v);
            if (!url) return false;
            editNodes(doc, ids, () => ({ link: url }) as Patch);
          }}
          remove={cur ? () => editNodes(doc, ids, () => ({ link: undefined }) as Patch) : undefined}
        />
      )}
    />
  );
}

function AlignText({ doc, ids, nodes }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[] }) {
  const ts = nodes[0].textStyle;
  const set = (p: Partial<NonNullable<SceneNode['textStyle']>>) => editNodes(doc, ids, (n) => (n.textStyle ? { textStyle: { ...n.textStyle, ...p } } : {}));
  return (
    <Drop
      label="Align text"
      align="end"
      trigger={
        <>
          <IconAlign size={20} />
          <Caret />
        </>
      }
      render={(close) => (
        <MenuList
          onDone={close}
          items={[
            { label: 'Align left', active: ts?.textAlign === 'left', onSelect: () => set({ textAlign: 'left' }) },
            { label: 'Align centre', active: ts?.textAlign === 'center', onSelect: () => set({ textAlign: 'center' }) },
            { label: 'Align right', active: ts?.textAlign === 'right', onSelect: () => set({ textAlign: 'right' }) },
            'sep',
            { label: 'Align top', active: ts?.verticalAlign === 'top', onSelect: () => set({ verticalAlign: 'top' }) },
            { label: 'Align middle', active: ts?.verticalAlign === 'middle', onSelect: () => set({ verticalAlign: 'middle' }) },
            { label: 'Align bottom', active: ts?.verticalAlign === 'bottom', onSelect: () => set({ verticalAlign: 'bottom' }) },
          ]}
        />
      )}
    />
  );
}

function StrokeControl({ doc, ids, nodes, label = 'Stroke style' }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[]; label?: string }) {
  const n0 = nodes[0];
  const style = strokeStyleOf(n0);
  const apply = (s: 'none' | 'solid' | 'dashed') =>
    editNodes(doc, ids, (n) => {
      if (s === 'none') return { strokes: [] };
      const strokes = n.strokes.length ? n.strokes.map((p) => ({ ...p, visible: true })) : [solid('#757575')];
      return { strokes, strokeWidth: n.strokeWidth || 3, strokeDash: s === 'dashed' ? dashFor(n.strokeWidth || 3) : [] };
    });
  const weight = (w: number) =>
    editNodes(doc, ids, (n) => ({ strokeWidth: w, strokes: n.strokes.length ? n.strokes : [solid('#757575')], strokeDash: n.strokeDash.length ? dashFor(w) : [] }));
  return (
    <Drop
      label={label}
      trigger={
        <>
          <IconStrokeStyle size={20} />
          <Caret />
        </>
      }
      render={(close) => (
        <>
          <MenuList
            onDone={close}
            items={[
              { label: 'No stroke', active: style === 'none', onSelect: () => apply('none') },
              { label: 'Solid', active: style === 'solid', onSelect: () => apply('solid') },
              { label: 'Dashed', active: style === 'dashed', onSelect: () => apply('dashed') },
            ]}
          />
          <div className="jam-sep-h" />
          <MenuList
            onDone={close}
            items={STROKE_WEIGHTS.map((w) => ({ label: `${w} px`, active: style !== 'none' && n0.strokeWidth === w, onSelect: () => weight(w) }))}
          />
        </>
      )}
    />
  );
}

// ---------- per-kind toolbars ----------

function ShapeBar({ doc, ids, nodes }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[] }) {
  const cur = nodes[0].shapeType ?? 'square';
  return (
    <>
      <Drop
        label="Shape type"
        trigger={
          <>
            <IconShapeSwap size={20} />
            <Caret />
          </>
        }
        popClass="jam-pop--grid"
        render={(close) => (
          <div className="jam-shapegrid">
            {ALL_SHAPES.map((t) => (
              <button
                key={t}
                type="button"
                className="jam-shapebtn"
                aria-label={SHAPE_LABELS[t]}
                aria-pressed={cur === t}
                title={SHAPE_LABELS[t]}
                onClick={() => {
                  editNodes(doc, ids, () => ({ shapeType: t as BoardShapeType }));
                  close();
                }}
              >
                <ShapeGlyph type={t} />
              </button>
            ))}
          </div>
        )}
      />
      <Divider />
      <FillColor doc={doc} ids={ids} nodes={nodes} />
      <Divider />
      <StrokeControl doc={doc} ids={ids} nodes={nodes} />
      <Divider />
      <FontControls doc={doc} ids={ids} nodes={nodes} />
      <Divider />
      <AlignText doc={doc} ids={ids} nodes={nodes} />
    </>
  );
}

function StickyBar({ doc, ids, nodes }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[] }) {
  const { user } = useAuth();
  const showing = !!nodes[0].authorName;
  return (
    <>
      <FillColor doc={doc} ids={ids} nodes={nodes} palette="sticky" />
      <Divider />
      <FontControls doc={doc} ids={ids} nodes={nodes} />
      <Divider />
      <Toggle
        label="Show author"
        on={showing}
        onClick={() => editNodes(doc, ids, (n) => ({ authorName: n.authorName ? '' : (user?.name ?? 'Me') }))}
      >
        <span className={`jam-authorbtn${showing ? ' is-on' : ''}`}>
          <IconAuthor size={18} />
        </span>
      </Toggle>
    </>
  );
}

function TextBar({ doc, ids, nodes }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[] }) {
  const cur = firstSolid(nodes[0].fills);
  return (
    <>
      <FontControls doc={doc} ids={ids} nodes={nodes} />
      <Divider />
      <AlignText doc={doc} ids={ids} nodes={nodes} />
      <Divider />
      <Drop
        label="Text colour"
        trigger={
          <>
            <Swatch hex={cur} />
            <Caret />
          </>
        }
        render={(close) => (
          <Swatches
            rows={PALETTE}
            value={cur}
            onPick={(hex) => {
              editNodes(doc, ids, (n) => ({ fills: withColor(n.fills, hex) }));
              close();
            }}
          />
        )}
      />
    </>
  );
}

const CAPS = ['none', 'arrow', 'triangle', 'circle', 'diamond'] as const;
const CAP_LABEL: Record<(typeof CAPS)[number], string> = { none: 'None', arrow: 'Arrow', triangle: 'Triangle', circle: 'Circle', diamond: 'Diamond' };

function ConnectorBar({ doc, ids, nodes }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[] }) {
  const n0 = nodes[0];
  const cur = firstSolid(n0.strokes);
  const dashed = n0.strokeDash.length > 0;
  const lt = n0.lineType ?? 'straight';
  const LineIcon = lt === 'curved' ? IconLineCurved : lt === 'elbow' ? IconLineElbow : IconLineStraight;
  return (
    <>
      <Drop
        label="Line colour"
        trigger={
          <>
            <Swatch hex={cur} />
            <Caret />
          </>
        }
        render={(close) => (
          <Swatches
            rows={PALETTE}
            value={cur}
            onPick={(hex) => {
              editNodes(doc, ids, (n) => ({ strokes: withColor(n.strokes, hex) }));
              close();
            }}
          />
        )}
      />
      <Divider />
      <Drop
        label="Stroke weight"
        trigger={
          <>
            <IconStrokeStyle size={20} />
            <Caret />
          </>
        }
        render={(close) => (
          <MenuList
            onDone={close}
            items={STROKE_WEIGHTS.map((w) => ({
              label: `${w} px`,
              active: n0.strokeWidth === w,
              onSelect: () => editNodes(doc, ids, (n) => ({ strokeWidth: w, strokeDash: n.strokeDash.length ? dashFor(w) : [] })),
            }))}
          />
        )}
      />
      <Divider />
      <Drop
        label="Add text"
        popClass="jam-pop--wide"
        trigger={<IconText size={20} />}
        render={(close) => (
          <TextInputPop label="Connector label" initial={n0.characters ?? ''} placeholder="Label" close={close} apply={(v) => void editNodes(doc, ids, () => ({ characters: v }))} />
        )}
      />
      <Divider />
      <Drop
        label="Line style"
        trigger={
          <>
            {dashed ? <IconLineDashed size={20} /> : <IconLineDash size={20} />}
            <Caret />
          </>
        }
        render={(close) => (
          <MenuList
            onDone={close}
            items={[
              { label: 'Solid', icon: <IconLineDash size={18} />, active: !dashed, onSelect: () => editNodes(doc, ids, () => ({ strokeDash: [] })) },
              { label: 'Dashed', icon: <IconLineDashed size={18} />, active: dashed, onSelect: () => editNodes(doc, ids, (n) => ({ strokeDash: dashFor(n.strokeWidth || 3) })) },
            ]}
          />
        )}
      />
      <Divider />
      <Drop
        label="Line type"
        trigger={
          <>
            <LineIcon size={20} />
            <Caret />
          </>
        }
        render={(close) => (
          <MenuList
            onDone={close}
            items={[
              { label: 'Curved', icon: <IconLineCurved size={18} />, active: lt === 'curved', onSelect: () => editNodes(doc, ids, () => ({ lineType: 'curved' })) },
              { label: 'Elbow', icon: <IconLineElbow size={18} />, active: lt === 'elbow', onSelect: () => editNodes(doc, ids, () => ({ lineType: 'elbow' })) },
              { label: 'Straight', icon: <IconLineStraight size={18} />, active: lt === 'straight', onSelect: () => editNodes(doc, ids, () => ({ lineType: 'straight' })) },
            ]}
          />
        )}
      />
      <Divider />
      <Drop
        label="Endpoints"
        align="end"
        popClass="jam-pop--ends"
        trigger={
          <>
            <CapGlyph cap={n0.arrowEnd ?? 'none'} />
            <Caret />
          </>
        }
        render={(close) => (
          <div className="jam-ends">
            <div className="jam-ends-col" role="group" aria-label="Start point">
              <div className="jam-ends-h">Start</div>
              {CAPS.map((c) => (
                <button key={c} type="button" className="jam-li" aria-label={`Start ${CAP_LABEL[c]}`} aria-pressed={(n0.arrowStart ?? 'none') === c} onClick={() => { editNodes(doc, ids, () => ({ arrowStart: c })); close(); }}>
                  <CapGlyph cap={c} flip />
                  <span className="jam-li-label">{CAP_LABEL[c]}</span>
                </button>
              ))}
            </div>
            <div className="jam-ends-col" role="group" aria-label="End point">
              <div className="jam-ends-h">End</div>
              {CAPS.map((c) => (
                <button key={c} type="button" className="jam-li" aria-label={`End ${CAP_LABEL[c]}`} aria-pressed={(n0.arrowEnd ?? 'none') === c} onClick={() => { editNodes(doc, ids, () => ({ arrowEnd: c })); close(); }}>
                  <CapGlyph cap={c} />
                  <span className="jam-li-label">{CAP_LABEL[c]}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      />
    </>
  );
}

/** Grows/shrinks a section to its children (plus padding) without moving the children on the page. */
export function resizeSectionToFit(doc: FacetDoc, id: string, pad = 40): void {
  const sec = doc.getNode(id);
  if (!sec) return;
  const kids = doc.getChildren(id).filter((k) => k.type !== 'connector' || k.width > 0);
  if (!kids.length) return;
  const b = worldBounds(doc, kids.map((k) => k.id));
  if (!b) return;
  const m = doc.getWorldMatrix(id);
  const ox = m[4];
  const oy = m[5];
  const nx = b.x - pad;
  const ny = b.y - pad;
  doc.stopCapturing();
  doc.transact(() => {
    for (const k of kids) doc.updateNode(k.id, { x: k.x + (ox - nx), y: k.y + (oy - ny) });
    doc.updateNode(id, { x: sec.x + (nx - ox), y: sec.y + (ny - oy), width: b.width + pad * 2, height: b.height + pad * 2 });
  });
  doc.stopCapturing();
}

function SectionBar({ doc, ids, nodes }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[] }) {
  const n0 = nodes[0];
  const cur = firstSolid(n0.fills);
  return (
    <>
      <Drop
        label="Section colour"
        trigger={
          <>
            <Swatch hex={cur} />
            <Caret />
          </>
        }
        render={(close) => (
          <Swatches
            rows={PALETTE}
            value={cur}
            onPick={(hex) => {
              editNodes(doc, ids, (n) => ({ fills: withColor(n.fills, hex) }));
              close();
            }}
          />
        )}
      />
      <Divider />
      <StrokeControl doc={doc} ids={ids} nodes={nodes} label="Section stroke" />
      <Divider />
      <Drop
        label="Rename section"
        popClass="jam-pop--wide"
        trigger={<IconRename size={20} />}
        render={(close) => <TextInputPop label="Section name" initial={n0.name} close={close} apply={(v) => (v.trim() ? void editNodes(doc, ids, () => ({ name: v.trim() })) : false)} />}
      />
      <Toggle label={n0.contentsHidden ? 'Show contents' : 'Hide contents'} on={!!n0.contentsHidden} onClick={() => editNodes(doc, ids, (n) => ({ contentsHidden: !n.contentsHidden }))}>
        {n0.contentsHidden ? <IconEyeOff size={20} /> : <IconEyeOpen size={20} />}
      </Toggle>
      <Divider />
      <Drop
        label="Lock"
        trigger={
          <>
            {n0.locked ? <IconLock size={20} /> : <IconUnlock size={20} />}
            <Caret />
          </>
        }
        render={(close) => (
          <MenuList
            onDone={close}
            items={[
              { label: 'Unlocked', active: !n0.locked, onSelect: () => editNodes(doc, ids, () => ({ locked: false })) },
              { label: 'Locked', active: n0.locked, onSelect: () => editNodes(doc, ids, () => ({ locked: true })) },
            ]}
          />
        )}
      />
      <Divider />
      <Toggle label="Resize to fit" onClick={() => resizeSectionToFit(doc, n0.id)}>
        <IconFit size={20} />
      </Toggle>
    </>
  );
}

function MultiBar({ doc, ids, nodes }: { doc: FacetDoc; ids: string[]; nodes: SceneNode[] }) {
  const fillable = nodes.filter((n) => n.type === 'shape' || n.type === 'sticky' || n.type === 'section');
  const texty = nodes.filter(hasText).filter((n) => n.type !== 'connector');
  return (
    <>
      {fillable.length > 0 && (
        <>
          <FillColor doc={doc} ids={fillable.map((n) => n.id)} nodes={fillable} />
          <Divider />
        </>
      )}
      {texty.length > 0 && (
        <>
          <FontControls doc={doc} ids={texty.map((n) => n.id)} nodes={texty} />
          <Divider />
        </>
      )}
      <Drop
        label="Align objects"
        trigger={
          <>
            <IconAlign size={20} />
            <Caret />
          </>
        }
        render={(close) => (
          <MenuList
            onDone={close}
            items={[
              { label: 'Align left', onSelect: () => alignSelection('left') },
              { label: 'Align horizontal centres', onSelect: () => alignSelection('hcenter') },
              { label: 'Align right', onSelect: () => alignSelection('right') },
              'sep',
              { label: 'Align top', onSelect: () => alignSelection('top') },
              { label: 'Align vertical centres', onSelect: () => alignSelection('vcenter') },
              { label: 'Align bottom', onSelect: () => alignSelection('bottom') },
            ]}
          />
        )}
      />
      <Drop
        label="Distribute"
        align="end"
        trigger={
          <>
            <span className="jam-size-label">Distribute</span>
            <Caret />
          </>
        }
        className="jam-size"
        render={(close) => (
          <MenuList
            onDone={close}
            items={[
              { label: 'Distribute horizontally', disabled: ids.length < 3, onSelect: () => distributeSelection('x') },
              { label: 'Distribute vertically', disabled: ids.length < 3, onSelect: () => distributeSelection('y') },
            ]}
          />
        )}
      />
    </>
  );
}

// ---------- the floating shell ----------

export function ContextToolbar() {
  useDocVersion();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const viewport = useEditor((s) => s.viewport);
  const readOnly = useEditor((s) => s.readOnly);
  const canvas = useEditor((s) => s.canvasSize);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 360, height: 32 });

  const nodes = doc ? selection.map((id) => doc.getNode(id)).filter((n): n is SceneNode => !!n) : [];
  const kind = toolbarKindOf(nodes);
  const ids = nodes.map((n) => n.id);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setSize((old) => (Math.abs(old.width - r.width) < 0.5 && Math.abs(old.height - r.height) < 0.5 ? old : { width: r.width, height: r.height }));
  });

  if (!doc || readOnly || !kind || kind === 'other') return null;
  const b = worldBounds(doc, ids);
  if (!b) return null;
  const view = { width: window.innerWidth || canvas.width, height: window.innerHeight || canvas.height };
  const pos = toolbarPosition(toScreenRect(b, viewport), size, view);

  return (
    <div className="jam-ctx" ref={ref} style={{ left: pos.left, top: pos.top }} role="toolbar" aria-label={`${kind} options`} data-kind={kind} onPointerDown={(e) => e.stopPropagation()}>
      {kind === 'shape' && <ShapeBar doc={doc} ids={ids} nodes={nodes} />}
      {kind === 'sticky' && <StickyBar doc={doc} ids={ids} nodes={nodes} />}
      {kind === 'connector' && <ConnectorBar doc={doc} ids={ids} nodes={nodes} />}
      {kind === 'section' && <SectionBar doc={doc} ids={ids} nodes={nodes} />}
      {kind === 'text' && <TextBar doc={doc} ids={ids} nodes={nodes} />}
      {kind === 'multi' && <MultiBar doc={doc} ids={ids} nodes={nodes} />}
    </div>
  );
}
