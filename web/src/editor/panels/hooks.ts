// Panel ↔ document glue: reactive reads of the selection and gesture-aware writes.
import { useCallback, useSyncExternalStore } from 'react';
import type { FacetDoc, SceneNode } from '@facet/shared';
import { useEditor } from '../state/store';

/** Re-renders on every document change; returns the doc version. */
export function useDocVersion(doc: FacetDoc | null): number {
  return useSyncExternalStore(
    useCallback((cb: () => void) => (doc ? doc.subscribe(cb) : () => {}), [doc]),
    () => doc?.version ?? 0,
  );
}

export const MIXED = Symbol('mixed');
export type Mixed<T> = T | typeof MIXED;

/** The shared value of `get` across nodes, or MIXED. */
export function mixedValue<T>(nodes: readonly SceneNode[], get: (n: SceneNode) => T): Mixed<T> {
  if (!nodes.length) return MIXED;
  const first = get(nodes[0]);
  const key = JSON.stringify(first);
  for (let i = 1; i < nodes.length; i++) if (JSON.stringify(get(nodes[i])) !== key) return MIXED;
  return first;
}

export interface PanelContext {
  doc: FacetDoc;
  pageId: string;
  nodes: SceneNode[];
  readOnly: boolean;
  /** Patches every selected node (one transaction). `gesture: 'start'` begins a new undo step. */
  update(fn: (n: SceneNode) => Partial<SceneNode> | null, gesture?: 'start' | 'continue'): void;
}

export function useSelectionNodes(): PanelContext | null {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const pageId = useEditor((s) => s.pageId);
  const readOnly = useEditor((s) => s.readOnly);
  useDocVersion(doc);
  if (!doc || !pageId) return null;
  const nodes = selection.map((id) => doc.getNode(id)).filter((n): n is SceneNode => !!n);
  const update: PanelContext['update'] = (fn, gesture = 'start') => {
    if (readOnly) return;
    if (gesture === 'start') doc.stopCapturing();
    doc.transact(() => {
      for (const n of nodes) {
        const cur = doc.getNode(n.id);
        if (!cur) continue;
        const patch = fn(cur);
        if (patch) doc.updateNode(n.id, patch);
      }
    });
  };
  return { doc, pageId, nodes, readOnly, update };
}
