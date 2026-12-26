// Left panel "Layers": page list and the layer tree for the current page.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ROOT_ID, type FacetDoc } from '@facet/shared';
import { IconChevronRight, IconEye, IconEyeOff, IconLock, IconPlus, IconTrash, IconUnlock } from '../../app/icons';
import { toggleLocked, toggleVisible, step } from '../engine/actions';
import { reparentKeepWorld } from '../engine/transform';
import { sortByDocumentOrder, topLevelIds } from '../engine/selection';
import { useEditor } from '../state/store';
import { NodeTypeIcon } from './icons';
import { useDocVersion } from './hooks';
import { ancestorsToExpand, canContain, flattenLayers, planDrop, rangeBetween, zoneFor, type DropZone } from './layerTree';

const ROW_H = 28;

/** Inline-editable text used for layer and page names. */
function NameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [v, setV] = useState(initial);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save ? v.trim() : null);
  };
  return (
    <input
      ref={ref}
      className="ed-layer-input"
      aria-label="Layer name"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(true)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      }}
    />
  );
}

function PagesSection({ doc }: { doc: FacetDoc }) {
  const pageId = useEditor((s) => s.pageId);
  const readOnly = useEditor((s) => s.readOnly);
  const setPage = useEditor((s) => s.setPage);
  const pages = doc.getPages();
  const [open, setOpen] = useState(true);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; below: boolean } | null>(null);
  const dragId = useRef<string | null>(null);

  const add = () => {
    if (readOnly) return;
    const id = step(doc, () => doc.createNode({ type: 'page', parentId: ROOT_ID, name: `Page ${pages.length + 1}` }));
    setPage(id);
    setRenaming(id);
  };
  const remove = (id: string) => {
    const idx = pages.findIndex((p) => p.id === id);
    const next = pages[idx + 1] ?? pages[idx - 1];
    step(doc, () => doc.deleteNodes([id]));
    if (useEditor.getState().pageId === id && next) setPage(next.id);
    setConfirmDel(null);
  };
  return (
    <section className="ed-pages" aria-label="Pages">
      <div className="ed-panel-head">
        <button className="ed-panel-title" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <IconChevronRight size={10} style={{ transform: open ? 'rotate(90deg)' : undefined }} />
          Pages
        </button>
        {!readOnly && (
          <button className="ed-iconbtn" aria-label="Add page" title="Add page" onClick={add}>
            <IconPlus size={14} />
          </button>
        )}
      </div>
      {open && (
        <ul className="ed-page-list">
          {pages.map((p) => (
            <li
              key={p.id}
              className="ed-page"
              data-active={p.id === pageId}
              data-drop={drop?.id === p.id ? (drop.below ? 'below' : 'above') : undefined}
              draggable={!readOnly && renaming !== p.id}
              onDragStart={(e) => {
                dragId.current = p.id;
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (!dragId.current || dragId.current === p.id) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                setDrop({ id: p.id, below: e.clientY > r.top + r.height / 2 });
              }}
              onDragLeave={() => setDrop((d) => (d?.id === p.id ? null : d))}
              onDrop={(e) => {
                e.preventDefault();
                const from = dragId.current;
                const d = drop;
                dragId.current = null;
                setDrop(null);
                if (!from || !d || from === p.id) return;
                const ids = pages.map((x) => x.id);
                const i = ids.indexOf(p.id);
                // pages are ascending; "below" in the list = later = in front of p
                const beforeId = d.below ? (ids[i + 1] === from ? (ids[i + 2] ?? null) : (ids[i + 1] ?? null)) : p.id;
                step(doc, () => doc.moveNode(from, ROOT_ID, beforeId));
              }}
              onDragEnd={() => {
                dragId.current = null;
                setDrop(null);
              }}
              onClick={() => setPage(p.id)}
              onDoubleClick={() => !readOnly && setRenaming(p.id)}
            >
              <button className="ed-page-btn" aria-current={p.id === pageId ? 'page' : undefined} aria-label={`Page ${p.name}`}>
                {renaming === p.id ? (
                  <NameInput
                    initial={p.name}
                    onDone={(name) => {
                      setRenaming(null);
                      if (name && name !== p.name) step(doc, () => doc.updateNode(p.id, { name }));
                    }}
                  />
                ) : (
                  <span className="ed-page-name">{p.name}</span>
                )}
              </button>
              {!readOnly && pages.length > 1 && renaming !== p.id && (
                <button
                  className="ed-iconbtn ed-row-action"
                  aria-label={`Delete page ${p.name}`}
                  title="Delete page"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (doc.getChildIds(p.id).length === 0) remove(p.id);
                    else setConfirmDel(p.id);
                  }}
                >
                  <IconTrash size={13} />
                </button>
              )}
              {confirmDel === p.id && (
                <div className="ed-confirm" role="alertdialog" aria-label="Delete page" onClick={(e) => e.stopPropagation()}>
                  <span>Delete “{p.name}” and its layers?</span>
                  <button className="ed-btn" onClick={() => setConfirmDel(null)}>
                    Cancel
                  </button>
                  <button className="ed-btn ed-btn-danger" autoFocus onClick={() => remove(p.id)}>
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function LayersPanel() {
  const doc = useEditor((s) => s.doc);
  useDocVersion();
  if (!doc) return null;
  return (
    <div className="ed-layers">
      <PagesSection doc={doc} />
      <LayerTree doc={doc} />
    </div>
  );
}

function LayerTree({ doc }: { doc: FacetDoc }) {
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const hoverId = useEditor((s) => s.hoverId);
  const renamingId = useEditor((s) => s.renamingId);
  const readOnly = useEditor((s) => s.readOnly);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [drop, setDrop] = useState<{ id: string; zone: DropZone } | null>(null);
  const dragIds = useRef<string[]>([]);
  const anchor = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [win, setWin] = useState({ top: 0, height: 600 });

  // windowing: only rows near the viewport are in the DOM (files can have thousands of layers)
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => setWin({ top: el.scrollTop, height: el.clientHeight });
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      ro.disconnect();
    };
  }, []);

  const rows = useMemo(
    () => (pageId ? flattenLayers(doc, pageId, expanded) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, pageId, expanded, doc.version],
  );

  // reveal and scroll to the selection
  const selKey = selection.join(',');
  useEffect(() => {
    if (!selection.length) return;
    const need = new Set<string>();
    for (const id of selection) for (const a of ancestorsToExpand(doc, id)) need.add(a);
    const missing = [...need].filter((a) => !expanded.has(a));
    if (missing.length) setExpanded((e) => new Set([...e, ...missing]));
    const last = selection[selection.length - 1];
    requestAnimationFrame(() => {
      const el = listRef.current;
      const i = flattenLayers(doc, useEditor.getState().pageId ?? '', new Set([...expanded, ...need])).findIndex((r) => r.id === last);
      if (!el || i < 0) return;
      const y = i * ROW_H;
      if (y < el.scrollTop) el.scrollTop = y;
      else if (y + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_H - el.clientHeight;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey, doc]);

  const toggle = useCallback((id: string) => {
    setExpanded((e) => {
      const n = new Set(e);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);

  const select = (e: React.MouseEvent, id: string) => {
    const st = useEditor.getState();
    if (e.shiftKey && anchor.current) {
      st.setSelection(rangeBetween(rows, anchor.current, id));
      return;
    }
    anchor.current = id;
    if (e.ctrlKey || e.metaKey) {
      st.setSelection(st.selection.includes(id) ? st.selection.filter((x) => x !== id) : [...st.selection, id]);
    } else {
      st.set({ selection: [id], focusContainerId: doc.getParent(id)?.type === 'page' ? null : st.focusContainerId });
    }
  };

  const onDrop = (targetId: string, zone: DropZone) => {
    const plan = planDrop(doc, dragIds.current, targetId, zone);
    if (!plan) return;
    const ids = sortByDocumentOrder(doc, topLevelIds(doc, dragIds.current));
    step(doc, () => {
      for (const id of ids) {
        const n = doc.getNode(id);
        if (!n) continue;
        if (n.parentId === plan.parentId) doc.moveNode(id, plan.parentId, plan.beforeId);
        else reparentKeepWorld(doc, id, plan.parentId, plan.beforeId);
      }
    });
    if (zone === 'inside') setExpanded((e) => new Set([...e, plan.parentId]));
  };

  const first = Math.max(0, Math.floor(win.top / ROW_H) - 12);
  const last2 = Math.min(rows.length, Math.ceil((win.top + win.height) / ROW_H) + 12);
  return (
    <section className="ed-layer-tree" aria-label="Layers">
      <div className="ed-panel-head">
        <span className="ed-panel-title">Layers</span>
      </div>
      <div
        className="ed-layer-list"
        ref={listRef}
        role="tree"
        aria-multiselectable="true"
        onPointerLeave={() => useEditor.getState().setHover(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) useEditor.getState().setSelection([]);
        }}
      >
        {rows.length === 0 && <div className="ed-empty">No layers yet. Draw something on the canvas.</div>}
        {rows.length > 0 && <div style={{ height: first * ROW_H }} aria-hidden="true" />}
        {rows.slice(first, last2).map((row) => {
          const n = doc.getNode(row.id);
          if (!n) return null;
          const selected = selection.includes(row.id);
          const isOpen = expanded.has(row.id);
          const component = n.type === 'component' || n.type === 'instance';
          return (
            <div
              key={row.id}
              role="treeitem"
              aria-selected={selected}
              aria-expanded={row.hasChildren ? isOpen : undefined}
              aria-label={n.name}
              data-layer-id={row.id}
              className="ed-layer"
              data-selected={selected}
              data-hover={hoverId === row.id && !selected}
              data-hidden={!n.visible}
              data-locked={n.locked}
              data-component={component}
              data-drop={drop?.id === row.id ? drop.zone : undefined}
              style={{ paddingLeft: 6 + row.depth * 14 }}
              draggable={!readOnly && renamingId !== row.id && !n.locked}
              onPointerEnter={() => useEditor.getState().setHover(row.id)}
              onClick={(e) => select(e, row.id)}
              onDoubleClick={() => !readOnly && useEditor.getState().set({ renamingId: row.id })}
              onContextMenu={(e) => {
                e.preventDefault();
                const st = useEditor.getState();
                if (!st.selection.includes(row.id)) st.setSelection([row.id]);
                st.set({ contextMenu: { x: e.clientX, y: e.clientY } });
              }}
              onDragStart={(e) => {
                const st = useEditor.getState();
                dragIds.current = st.selection.includes(row.id) ? [...st.selection] : [row.id];
                if (!st.selection.includes(row.id)) st.setSelection([row.id]);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', n.name);
              }}
              onDragOver={(e) => {
                if (!dragIds.current.length) return;
                const r = e.currentTarget.getBoundingClientRect();
                const zone = zoneFor(e.clientY - r.top, r.height, canContain(doc, row.id));
                if (!planDrop(doc, dragIds.current, row.id, zone)) return setDrop(null);
                e.preventDefault();
                setDrop((d) => (d?.id === row.id && d.zone === zone ? d : { id: row.id, zone }));
              }}
              onDragLeave={() => setDrop((d) => (d?.id === row.id ? null : d))}
              onDrop={(e) => {
                e.preventDefault();
                const z = drop;
                setDrop(null);
                if (z && z.id === row.id) onDrop(row.id, z.zone);
                dragIds.current = [];
              }}
              onDragEnd={() => {
                dragIds.current = [];
                setDrop(null);
              }}
            >
              <button
                className="ed-layer-chev"
                tabIndex={-1}
                aria-label={isOpen ? 'Collapse' : 'Expand'}
                style={{ visibility: row.hasChildren ? 'visible' : 'hidden' }}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(row.id);
                }}
              >
                <IconChevronRight size={10} style={{ transform: isOpen ? 'rotate(90deg)' : undefined }} />
              </button>
              <span className="ed-layer-icon">
                <NodeTypeIcon type={n.type} size={14} />
              </span>
              {renamingId === row.id ? (
                <NameInput
                  initial={n.name}
                  onDone={(name) => {
                    useEditor.getState().set({ renamingId: null });
                    if (name && name !== n.name) step(doc, () => doc.updateNode(row.id, { name }));
                  }}
                />
              ) : (
                <span className="ed-layer-name">{n.name}</span>
              )}
              {!readOnly && (
                <span className="ed-layer-actions">
                  <button
                    className="ed-iconbtn ed-row-action"
                    data-on={n.locked}
                    aria-label={n.locked ? `Unlock ${n.name}` : `Lock ${n.name}`}
                    title={n.locked ? 'Unlock' : 'Lock'}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLocked([row.id]);
                    }}
                  >
                    {n.locked ? <IconLock size={13} /> : <IconUnlock size={13} />}
                  </button>
                  <button
                    className="ed-iconbtn ed-row-action"
                    data-on={!n.visible}
                    aria-label={n.visible ? `Hide ${n.name}` : `Show ${n.name}`}
                    title={n.visible ? 'Hide' : 'Show'}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleVisible([row.id]);
                    }}
                  >
                    {n.visible ? <IconEye size={13} /> : <IconEyeOff size={13} />}
                  </button>
                </span>
              )}
            </div>
          );
        })}
        {rows.length > 0 && <div style={{ height: Math.max(0, rows.length - last2) * ROW_H }} aria-hidden="true" />}
      </div>
    </section>
  );
}
