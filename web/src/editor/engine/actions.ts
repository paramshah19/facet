// High-level editing actions shared by commands, the canvas controller and the layers panel.
// Each action is one undo step.
import {
  FRAME_LIKE_TYPES,
  apply,
  invert,
  localMatrix,
  multiply,
  scale,
  translate,
  type FacetDoc,
  type Point,
  type Rect,
  type SceneNode,
  type Asset,
} from '@facet/shared';
import { api } from '../../app/api';
import { editor, useEditor } from '../state/store';
import { alignRects, distributeRects, type AlignOp } from './align';
import { nodeBounds, selectionBounds, sortByDocumentOrder, topLevelIds } from './selection';
import { deltaToParent, transformFromWorld } from './transform';
import { ungroup, wrapNodes } from './groups';
import { primeImage } from './images';
import { screenToPage, fitRect, clampZoom } from './viewport';

export function currentDoc(): FacetDoc | null {
  return useEditor.getState().doc;
}

export function canEdit(): boolean {
  const s = useEditor.getState();
  return !!s.doc && !s.readOnly;
}

/** Selected ids that still exist, without descendants of other selected ids. */
export function selectedTop(): string[] {
  const s = useEditor.getState();
  if (!s.doc) return [];
  return sortByDocumentOrder(s.doc, topLevelIds(s.doc, s.selection));
}

/** Runs `fn` as one fresh undo step. */
export function step<T>(doc: FacetDoc, fn: () => T): T {
  doc.stopCapturing();
  const r = doc.transact(fn);
  doc.stopCapturing();
  return r;
}

/** Deepest visible, unlocked frame-like node containing page point `p` (null = page). */
export function frameAt(doc: FacetDoc, parentId: string, p: Point, exclude?: ReadonlySet<string>): string | null {
  const kids = doc.getChildIds(parentId);
  for (let i = kids.length - 1; i >= 0; i--) {
    const n = doc.getNode(kids[i]);
    if (!n || !n.visible || n.locked || exclude?.has(n.id)) continue;
    if (n.type === 'group') {
      const inner = frameAt(doc, n.id, p, exclude);
      if (inner) return inner;
      continue;
    }
    if (!FRAME_LIKE_TYPES.has(n.type) && n.type !== 'section') continue; // board: sections capture drops
    const local = apply(invert(doc.getWorldMatrix(n.id)), p);
    if (local.x >= 0 && local.y >= 0 && local.x <= n.width && local.y <= n.height) {
      return frameAt(doc, n.id, p, exclude) ?? n.id;
    }
  }
  return null;
}

export function deleteSelection(): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  const ids = selectedTop().filter((id) => doc.getNode(id)?.type !== 'page');
  if (!ids.length) return;
  step(doc, () => doc.deleteNodes(ids));
  useEditor.getState().set({ selection: [], hoverId: null });
}

/** Duplicates nodes in place (copies go directly in front of their originals). */
export function duplicateNodes(doc: FacetDoc, ids: readonly string[], offset: Point = { x: 0, y: 0 }): string[] {
  const out: string[] = [];
  doc.transact(() => {
    for (const id of sortByDocumentOrder(doc, topLevelIds(doc, ids))) {
      const n = doc.getNode(id);
      if (!n?.parentId) continue;
      const sibs = doc.getChildIds(n.parentId);
      const before = sibs[sibs.indexOf(id) + 1] ?? null;
      const payload = doc.serializeSubtrees([id]);
      const d = deltaToParent(doc.getWorldMatrix(n.parentId), offset);
      const { roots } = doc.insertSubtrees(payload, n.parentId, before, (copy, _o, isRoot) =>
        isRoot ? { ...copy, x: copy.x + d.x, y: copy.y + d.y } : copy,
      );
      out.push(...roots);
    }
  });
  return out;
}

export function duplicateSelection(): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  const ids = selectedTop();
  if (!ids.length) return;
  const copies = step(doc, () => duplicateNodes(doc, ids));
  useEditor.getState().setSelection(copies);
}

/** Moves nodes by a page-space delta. */
export function moveNodesBy(doc: FacetDoc, ids: readonly string[], d: Point): void {
  doc.transact(() => {
    for (const id of ids) {
      const n = doc.getNode(id);
      if (!n?.parentId || n.locked) continue;
      const l = deltaToParent(doc.getWorldMatrix(n.parentId), d);
      doc.updateNode(id, { x: n.x + l.x, y: n.y + l.y });
    }
  });
}

export function nudge(dx: number, dy: number): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  const ids = selectedTop();
  if (!ids.length) return;
  // consecutive nudges within the capture timeout merge into one undo step (like Figma)
  moveNodesBy(doc, ids, { x: dx, y: dy });
}

/** Align selection (or a single node to its parent frame). */
export function alignSelection(op: AlignOp): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  const ids = selectedTop();
  if (!ids.length) return;
  const rects = ids.map((id) => nodeBounds(doc, id)!);
  let target: Rect | undefined;
  if (ids.length === 1) {
    const parent = doc.getParent(ids[0]);
    if (!parent || parent.type === 'page') return;
    target = nodeBounds(doc, parent.id) ?? undefined;
  }
  const deltas = alignRects(rects, op, target);
  step(doc, () => ids.forEach((id, i) => moveNodesBy(doc, [id], deltas[i])));
}

export function distributeSelection(axis: 'x' | 'y'): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  const ids = selectedTop();
  if (ids.length < 3) return;
  const rects = ids.map((id) => nodeBounds(doc, id)!);
  const deltas = distributeRects(rects, axis);
  step(doc, () => ids.forEach((id, i) => moveNodesBy(doc, [id], deltas[i])));
}

/** Flips nodes about the selection's centre in page space. */
export function flipSelection(axis: 'x' | 'y'): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  const ids = selectedTop();
  const b = selectionBounds(doc, ids);
  if (!b) return;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const F = multiply(translate(cx, cy), multiply(scale(axis === 'x' ? -1 : 1, axis === 'y' ? -1 : 1), translate(-cx, -cy)));
  step(doc, () => {
    for (const id of ids) {
      const n = doc.getNode(id)!;
      const world = multiply(F, doc.getWorldMatrix(id));
      const t = transformFromWorld(world, doc.getWorldMatrix(n.parentId!), n.width, n.height, axis === 'y');
      doc.updateNode(id, t);
    }
  });
}

export function toggleVisible(ids = selectedTop()): void {
  const doc = currentDoc();
  if (!doc || !canEdit() || !ids.length) return;
  const anyVisible = ids.some((id) => doc.getNode(id)?.visible);
  step(doc, () => ids.forEach((id) => doc.updateNode(id, { visible: !anyVisible })));
}

export function toggleLocked(ids = selectedTop()): void {
  const doc = currentDoc();
  if (!doc || !canEdit() || !ids.length) return;
  const anyUnlocked = ids.some((id) => !doc.getNode(id)?.locked);
  step(doc, () => ids.forEach((id) => doc.updateNode(id, { locked: anyUnlocked })));
  if (anyUnlocked) useEditor.getState().setSelection([]);
}

export function groupSelection(): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  const ids = selectedTop();
  if (!ids.length) return;
  const gid = step(doc, () => wrapNodes(doc, ids, 'group'));
  if (gid) useEditor.getState().setSelection([gid]);
}

export function frameSelection(): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  const ids = selectedTop();
  if (!ids.length) return;
  const fid = step(doc, () => wrapNodes(doc, ids, 'frame'));
  if (fid) useEditor.getState().setSelection([fid]);
}

export function ungroupSelection(): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  const groups = selectedTop().filter((id) => doc.getNode(id)?.type === 'group');
  if (!groups.length) return;
  const kids = step(doc, () => groups.flatMap((g) => ungroup(doc, g)));
  useEditor.getState().setSelection(kids);
}

export function reorderSelection(where: 'forward' | 'backward' | 'front' | 'back'): void {
  const doc = currentDoc();
  if (!doc || !canEdit()) return;
  let ids = selectedTop();
  if (!ids.length) return;
  // move the front-most first when bringing forward, so relative order is kept
  if (where === 'forward' || where === 'back') ids = [...ids].reverse();
  step(doc, () => ids.forEach((id) => doc.reorder(id, where)));
}

export function selectAll(): void {
  const s = useEditor.getState();
  if (!s.doc || !s.pageId) return;
  const sel = s.selection.map((id) => s.doc!.getNode(id)).filter(Boolean) as SceneNode[];
  const parent = sel.length && sel[0].parentId && s.doc.getNode(sel[0].parentId)?.type !== 'page' ? sel[0].parentId : null;
  const scope = s.focusContainerId ?? parent ?? s.pageId;
  s.setSelection(s.doc.getChildren(scope).filter((n) => n.visible && !n.locked).map((n) => n.id));
}

export function selectParent(): void {
  const s = useEditor.getState();
  const doc = s.doc;
  if (!doc) return;
  const first = s.selection[0];
  const parent = first ? doc.getParent(first) : undefined;
  if (parent && parent.type !== 'page' && parent.type !== 'document') {
    s.set({ selection: [parent.id], focusContainerId: doc.getParent(parent.id)?.type === 'page' ? null : parent.parentId });
  } else s.set({ selection: [], focusContainerId: null });
}

export function selectChildren(): void {
  const s = useEditor.getState();
  const doc = s.doc;
  if (!doc) return;
  const kids = s.selection.flatMap((id) => doc.getChildren(id).filter((k) => k.visible && !k.locked).map((k) => k.id));
  if (kids.length) s.set({ selection: kids, focusContainerId: s.selection.length === 1 ? s.selection[0] : null });
}

export function selectSibling(dir: 1 | -1): void {
  const s = useEditor.getState();
  const doc = s.doc;
  if (!doc || !s.pageId) return;
  const first = s.selection[0];
  if (!first) {
    const kids = doc.getChildIds(s.pageId);
    if (kids.length) s.setSelection([dir > 0 ? kids[0] : kids[kids.length - 1]]);
    return;
  }
  const n = doc.getNode(first);
  if (!n?.parentId) return;
  const sibs = doc.getChildIds(n.parentId);
  const i = sibs.indexOf(first);
  const next = sibs[(i + dir + sibs.length) % sibs.length];
  if (next) s.setSelection([next]);
}

// ---- viewport ----

export function zoomTo(zoom: number, anchor?: Point): void {
  const s = useEditor.getState();
  const a = anchor ?? { x: s.canvasSize.width / 2, y: s.canvasSize.height / 2 };
  const page = screenToPage(s.viewport, a);
  const z = clampZoom(zoom);
  s.setViewport({ zoom: z, x: a.x - page.x * z, y: a.y - page.y * z });
}

export function zoomToRect(r: Rect | null, maxZoom = 1): void {
  const s = useEditor.getState();
  if (!r) return;
  s.setViewport(fitRect(r, s.canvasSize.width, s.canvasSize.height, 64, maxZoom));
}

export function zoomToFit(): void {
  const s = useEditor.getState();
  if (!s.doc || !s.pageId) return;
  const ids = s.doc.getChildIds(s.pageId);
  if (!ids.length) {
    s.setViewport({ zoom: 1, x: s.canvasSize.width / 2, y: s.canvasSize.height / 2 });
    return;
  }
  zoomToRect(selectionBounds(s.doc, ids), 1);
}

export function zoomToSelection(): void {
  const s = useEditor.getState();
  if (!s.doc || !s.selection.length) return;
  zoomToRect(selectionBounds(s.doc, s.selection), 256);
}

/** Centre of the visible canvas in page coordinates. */
export function viewportCenter(): Point {
  const s = useEditor.getState();
  return screenToPage(s.viewport, { x: s.canvasSize.width / 2, y: s.canvasSize.height / 2 });
}

// ---- images ----

function decodeSize(file: Blob): Promise<{ width: number; height: number; img: HTMLImageElement } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight, img });
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Uploads an image file and places it as a rectangle with an image fill, centred on `at`. */
export async function placeImage(file: File | Blob, at?: Point, parentId?: string | null): Promise<string | null> {
  const s = useEditor.getState();
  const doc = s.doc;
  if (!doc || !s.pageId || !s.fileId || s.readOnly) return null;
  const local = await decodeSize(file);
  const form = new FormData();
  form.append('file', file, (file as File).name ?? 'image.png');
  const { asset } = await api.post<{ asset: Asset }>(`/files/${encodeURIComponent(s.fileId)}/assets`, form);
  if (local) primeImage(asset.id, local.img);
  let w = asset.width || local?.width || 200;
  let h = asset.height || local?.height || 200;
  const max = 2000;
  if (w > max || h > max) {
    const k = max / Math.max(w, h);
    w *= k;
    h *= k;
  }
  const center = at ?? viewportCenter();
  const parent = parentId ?? frameAt(doc, s.pageId, center) ?? s.pageId;
  const lp = apply(invert(doc.getWorldMatrix(parent)), center);
  const name = ((file as File).name ?? 'Image').replace(/\.[a-z0-9]+$/i, '') || 'Image';
  const id = step(doc, () =>
    doc.createNode({
      type: 'rectangle',
      parentId: parent,
      name,
      x: Math.round(lp.x - w / 2),
      y: Math.round(lp.y - h / 2),
      width: Math.round(w),
      height: Math.round(h),
      fills: [{ type: 'image', assetId: asset.id, scaleMode: 'fill', opacity: 1, visible: true }],
    }),
  );
  useEditor.getState().setSelection([id]);
  return id;
}

/** Opens a file picker for images and places them. */
export function pickAndPlaceImages(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml';
  input.multiple = true;
  input.onchange = async () => {
    const files = [...(input.files ?? [])];
    let i = 0;
    for (const f of files) {
      const c = viewportCenter();
      await placeImage(f, { x: c.x + i * 24, y: c.y + i * 24 }).catch((e) => console.error('image upload failed', e));
      i++;
    }
  };
  input.click();
}

/** Local matrix helper re-export for tools. */
export { localMatrix };

/** Keeps selection valid after document changes (undo, remote deletes). */
export function pruneSelection(): void {
  const s = editor.get();
  if (!s.doc) return;
  const doc = s.doc;
  const valid = s.selection.filter((id) => doc.has(id) && doc.getPageOf(id)?.id === s.pageId);
  const patch: Partial<typeof s> = {};
  if (valid.length !== s.selection.length) patch.selection = valid;
  if (s.hoverId && !doc.has(s.hoverId)) patch.hoverId = null;
  if (s.editingTextId && !doc.has(s.editingTextId)) patch.editingTextId = null;
  if (s.focusContainerId && !doc.has(s.focusContainerId)) patch.focusContainerId = null;
  if (s.pageId && !doc.has(s.pageId)) {
    patch.pageId = doc.getPages()[0]?.id ?? null;
    patch.selection = [];
  }
  if (Object.keys(patch).length) s.set(patch);
}
