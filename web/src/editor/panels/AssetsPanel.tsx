// Left "Assets" tab: local components (live thumbnails) and shared styles.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FacetDoc, SceneNode, SharedStyle } from '@facet/shared';
import { createInstance, listComponents } from '../components/components';
import { renderScene } from '../engine/render';
import { visibleRect } from '../engine/viewport';
import { useEditor } from '../state/store';
import { IconButton } from './controls';
import { useDocVersion } from './hooks';
import { IcComponent, IcSearch, IcTrash } from './icons';
import { StyleChip } from './PaintList';
import { applyStyle, deleteStyle, listStyles, renameStyle, type StyleTarget } from './styles';

export const COMPONENT_DRAG_TYPE = 'application/x-facet-component';

function Thumb({ doc, comp, version }: { doc: FacetDoc; comp: SceneNode; version: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const box = { w: 88, h: 64 };
    const pr = Math.min(2, window.devicePixelRatio || 1);
    const s = Math.min(box.w / Math.max(1, comp.width), box.h / Math.max(1, comp.height), 1);
    const w = Math.max(1, Math.round(comp.width * s));
    const h = Math.max(1, Math.round(comp.height * s));
    canvas.width = Math.round(w * pr);
    canvas.height = Math.round(h * pr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    try {
      // draw the component alone at its own origin: undo its position/rotation by rendering it as root
      const m = doc.getWorldMatrix(comp.id);
      renderScene(ctx, doc, [comp.id], { matrix: [s, 0, 0, s, -m[4] * s, -m[5] * s], pixelRatio: pr });
    } catch {
      /* thumbnail is best effort */
    }
  }, [doc, comp, version]);
  return <canvas ref={ref} aria-hidden="true" />;
}

const KIND_TARGET: Record<SharedStyle['kind'], StyleTarget> = { fill: 'fill', text: 'text', effect: 'effect' } as Record<SharedStyle['kind'], StyleTarget>;

export function AssetsPanel() {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const readOnly = useEditor((s) => s.readOnly);
  const selection = useEditor((s) => s.selection);
  const version = useDocVersion(doc);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const comps = useMemo(
    () => (doc ? listComponents(doc).filter((c) => !q || c.name.toLowerCase().includes(q)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, version, q],
  );
  const styles = useMemo(
    () => (doc ? listStyles(doc).filter((s) => !q || s.name.toLowerCase().includes(q)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, version, q],
  );
  if (!doc || !pageId) return <div className="pp-assets"><div className="pp-hint" style={{ padding: 12 }}>No file open.</div></div>;

  const insert = (comp: SceneNode) => {
    if (readOnly) return;
    const st = useEditor.getState();
    const vr = visibleRect(st.viewport, st.canvasSize.width, st.canvasSize.height);
    // into the selected frame when there is one, else onto the page
    const sel = selection.length === 1 ? doc.getNode(selection[0]) : undefined;
    const intoFrame = sel && (sel.type === 'frame' || sel.type === 'component') && sel.id !== comp.id ? sel : undefined;
    const parentId = intoFrame ? intoFrame.id : pageId;
    const x = intoFrame ? Math.max(0, (intoFrame.width - comp.width) / 2) : Math.round(vr.x + vr.width / 2 - comp.width / 2);
    const y = intoFrame ? Math.max(0, (intoFrame.height - comp.height) / 2) : Math.round(vr.y + vr.height / 2 - comp.height / 2);
    doc.stopCapturing();
    const id = createInstance(doc, comp.id, parentId, x, y);
    if (id) useEditor.getState().setSelection([id]);
  };

  const applyToSelection = (s: SharedStyle) => {
    if (readOnly || !selection.length) return;
    doc.stopCapturing();
    applyStyle(doc, selection, KIND_TARGET[s.kind], s.id);
  };

  return (
    <div className="pp-assets" aria-label="Assets">
      <label className="pp-assets-search">
        <IcSearch />
        <input
          aria-label="Search assets"
          placeholder="Search assets"
          value={query}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>
      <section className="pp-section" aria-label="Components">
        <header className="pp-section-head">
          <h3 className="pp-section-title">Components</h3>
        </header>
        {comps.length === 0 ? (
          <div className="pp-hint">{q ? 'No components match.' : 'No components yet. Select layers and press Ctrl+Alt+K to create one.'}</div>
        ) : (
          <div className="pp-asset-grid">
            {comps.map((c) => (
              <button
                key={c.id}
                type="button"
                className="pp-asset"
                title={`Insert ${c.name}`}
                draggable={!readOnly}
                disabled={readOnly}
                onClick={() => insert(c)}
                onDragStart={(e) => {
                  e.dataTransfer.setData(COMPONENT_DRAG_TYPE, c.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
              >
                <span className="pp-asset-thumb">
                  <Thumb doc={doc} comp={c} version={version} />
                </span>
                <span className="pp-asset-name">
                  <IcComponent size={11} /> {c.name}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
      <section className="pp-section" aria-label="Styles">
        <header className="pp-section-head">
          <h3 className="pp-section-title">Styles</h3>
        </header>
        {styles.length === 0 ? (
          <div className="pp-hint">{q ? 'No styles match.' : 'No shared styles yet. Create them from the style button in Fill, Text or Effects.'}</div>
        ) : (
          styles.map((s) => (
            <div className="pp-asset-style-row" key={s.id}>
              {renaming === s.id ? (
                <input
                  className="pp-text"
                  autoFocus
                  defaultValue={s.name}
                  aria-label="Style name"
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                  onBlur={(e) => {
                    renameStyle(doc, s.id, e.target.value);
                    setRenaming(null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="pp-style-row"
                  title={selection.length ? `Apply ${s.name} to selection (double-click to rename)` : 'Double-click to rename'}
                  onClick={() => applyToSelection(s)}
                  onDoubleClick={() => !readOnly && setRenaming(s.id)}
                >
                  <StyleChip style={s} />
                  <span>{s.name}</span>
                </button>
              )}
              <IconButton label={`Delete style ${s.name}`} disabled={readOnly} onClick={() => deleteStyle(doc, s.id)}>
                <IcTrash />
              </IconButton>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
