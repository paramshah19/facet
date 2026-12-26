// Keeps derived geometry in sync after local edits: auto-sized text boxes and group bounds.
// Runs in a microtask after each local change so it merges into the same undo step.
import type { FacetDoc } from '@facet/shared';
import { normalizeGroupsFor } from './groups';
import { autoSizeText } from './text';

let suspended = 0;

/** Run `fn` without triggering normalisation (undo/redo replays already-normalised states). */
export function withoutNormalize<T>(fn: () => T): T {
  suspended++;
  try {
    return fn();
  } finally {
    suspended--;
  }
}

/** Fits auto-resizing text nodes among `ids` to their content. */
export function fitTextNodes(doc: FacetDoc, ids: Iterable<string>): void {
  doc.transact(() => {
    for (const id of ids) {
      const n = doc.getNode(id);
      if (!n || n.type !== 'text') continue;
      const size = autoSizeText(n);
      if (!size) continue;
      if (Math.abs(size.width - n.width) > 0.01 || Math.abs(size.height - n.height) > 0.01) doc.updateNode(id, size);
    }
  });
}

export function startNormalizer(doc: FacetDoc): () => void {
  let pending = new Set<string>();
  let structure = false;
  let scheduled = false;
  let active = true;
  const run = () => {
    scheduled = false;
    if (!active) return;
    const ids = pending;
    const all = structure;
    pending = new Set();
    structure = false;
    doc.transact(() => {
      fitTextNodes(doc, ids);
      normalizeGroupsFor(doc, all ? null : ids);
    });
  };
  const off = doc.subscribe((ch) => {
    if (!ch.local || suspended) return;
    ch.changedIds.forEach((id) => pending.add(id));
    if (ch.structureChanged) structure = true;
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(run);
    }
  });
  return () => {
    active = false;
    off();
  };
}
