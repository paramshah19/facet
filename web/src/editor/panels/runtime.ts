// Background behaviours for design tools, attached once per open document:
//   1. drag-reorder of auto-layout children,
//   2. component overrides + instance sync,
//   3. shared style propagation,
//   4. auto layout re-flow.
// Only local user edits trigger work (origin LOCAL_ORIGIN). Remote edits were already processed by
// the client that made them; undo/redo restore states that were already consistent. Our own writes
// are tagged via transaction meta so they never re-trigger us, and they run right after the user's
// transaction so the UndoManager merges them into the same undo step.
import * as Y from 'yjs';
import { LOCAL_ORIGIN, type FacetDoc, type SceneNode } from '@facet/shared';
import { isAutoLayoutFrame, isFlowChild, relayout, reorderTarget } from '../layout/autoLayout';
import { recordOverrides, syncAffected } from '../components/components';
import { propagateStyles } from './styles';

const RUNTIME_META = 'facet-design-runtime';

export interface RuntimeOptions {
  /** Defer re-flowing nodes the user is dragging until the pointer is released. */
  trackPointer?: boolean;
}

function changedIdsOf(doc: FacetDoc, tr: Y.Transaction): Set<string> {
  const ids = new Set<string>();
  for (const [type, keys] of tr.changed) {
    if ((type as unknown) === doc.nodes) {
      for (const k of keys) if (k) ids.add(k);
    } else if (type instanceof Y.Map && type.parent === doc.nodes) {
      const id = type.get('id');
      if (typeof id === 'string') ids.add(id);
    }
  }
  return ids;
}

export function attachDesignRuntime(doc: FacetDoc, opts: RuntimeOptions = {}): () => void {
  // last known snapshot of every node (immutable references), for move detection and deleted parents
  const prev = new Map<string, SceneNode>();
  for (const n of doc.allNodes()) prev.set(n.id, n);
  let currentTr: Y.Transaction | null = null;
  let pointerDown = false;
  const dragging = new Set<string>();
  let depth = 0;

  const onBeforeObservers = (tr: Y.Transaction) => {
    currentTr = tr;
  };
  doc.ydoc.on('beforeObserverCalls', onBeforeObservers);

  /** Runs `fn` as a runtime write; returns ids changed by it. */
  const runtimeWrite = (fn: () => void): Set<string> => {
    let changed = new Set<string>();
    doc.ydoc.transact((tr) => {
      tr.meta.set(RUNTIME_META, true);
      fn();
      changed = changedIdsOf(doc, tr);
    }, LOCAL_ORIGIN);
    return changed;
  };

  const layoutPass = (ids: Set<string>, formerParents: Set<string>) => {
    for (const p of relayout(doc, ids, formerParents)) {
      // while dragging, the dragged node follows the pointer; everything else re-flows around it
      if (pointerDown && dragging.has(p.id)) continue;
      doc.updateNode(p.id, p.patch);
    }
  };

  const process = (changedIds: Set<string>, stylesChanged: boolean) => {
    const formerParents = new Set<string>();
    const moved: string[] = [];
    for (const id of changedIds) {
      const before = prev.get(id);
      const now = doc.getNode(id);
      if (before?.parentId && (!now || now.parentId !== before.parentId)) formerParents.add(before.parentId);
      if (!now || !now.parentId) continue;
      const parent = doc.getNode(now.parentId);
      if (!isAutoLayoutFrame(parent) || !isFlowChild(now)) continue;
      const reparented = !!before && before.parentId !== now.parentId;
      const movedOnly =
        !!before && !reparented && (before.x !== now.x || before.y !== now.y) && before.width === now.width && before.height === now.height;
      if (reparented || movedOnly) moved.push(id);
    }

    runtimeWrite(() => {
      for (const id of moved) {
        const t = reorderTarget(doc, id);
        if (t) doc.moveNode(id, doc.getNode(id)!.parentId!, t.beforeId);
        if (pointerDown) dragging.add(id);
      }
      recordOverrides(doc, changedIds);
      const synced = new Set<string>();
      for (const id of syncAffected(doc, changedIds)) synced.add(id);
      if (stylesChanged) for (const id of propagateStyles(doc)) synced.add(id);
      const all = new Set([...changedIds, ...synced]);
      // nodes inside synced instances changed too
      for (const id of synced) for (const d of doc.getDescendantIds(id)) all.add(d);
      layoutPass(all, formerParents);
    });
  };

  const off = doc.subscribe((change) => {
    const tr = currentTr;
    try {
      const ours = !!tr && tr.meta.get(RUNTIME_META) === true;
      const userEdit = !!tr && tr.origin === LOCAL_ORIGIN && !ours;
      if (userEdit && depth < 4) {
        depth++;
        try {
          process(change.changedIds, change.stylesChanged);
        } finally {
          depth--;
        }
      }
    } finally {
      for (const id of change.changedIds) {
        const n = doc.getNode(id);
        if (n) prev.set(id, n);
        else prev.delete(id);
      }
    }
  });

  // after a drag ends, settle the dragged nodes into their slots
  const down = () => {
    pointerDown = true;
  };
  const up = () => {
    pointerDown = false;
    if (!dragging.size) return;
    const ids = new Set([...dragging].filter((id) => doc.has(id)));
    dragging.clear();
    runtimeWrite(() => layoutPass(ids, new Set()));
  };
  const track = opts.trackPointer && typeof window !== 'undefined';
  if (track) {
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  }

  return () => {
    off();
    doc.ydoc.off('beforeObserverCalls', onBeforeObservers);
    if (track) {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    }
  };
}

/** Test hook: whether a change was produced by the runtime. */
export const RUNTIME_META_KEY = RUNTIME_META;
