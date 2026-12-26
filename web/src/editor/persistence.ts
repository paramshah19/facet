// Loading a file and HTTP autosave (used when realtime collaboration is not connected).
// Saves send only the Yjs delta since the last successful save; the server merges it.
import * as Y from 'yjs';
import { FacetDoc, unionRects, transformRect, type FileMeta, type Rect } from '@facet/shared';
import { api, ApiRequestError } from '../app/api';
import { useEditor, type SaveStatus } from './state/store';
import { renderScene } from './engine/render';
import { loadImage } from './engine/images';

export async function loadFile(fileId: string): Promise<{ file: FileMeta; doc: FacetDoc }> {
  const id = encodeURIComponent(fileId);
  const [{ file }, content] = await Promise.all([
    api.get<{ file: FileMeta }>(`/files/${id}`),
    api.get<Uint8Array>(`/files/${id}/content`),
  ]);
  const doc = content && content.byteLength ? FacetDoc.fromState(content) : FacetDoc.create();
  if (!doc.getPages().length) doc.createNode({ type: 'page', parentId: 'root', name: 'Page 1' });
  return { file, doc };
}

const DEBOUNCE_MS = 800;
const THUMB_INTERVAL_MS = 30_000;
const THUMB_WIDTH = 400;

/** Page-space bounds of all visible content on a page. */
export function pageContentBounds(doc: FacetDoc, pageId: string): Rect | null {
  return unionRects(
    doc
      .getChildren(pageId)
      .filter((n) => n.visible)
      .map((n) => transformRect(doc.getWorldMatrix(n.id), { x: 0, y: 0, width: n.width, height: n.height })),
  );
}

/** PNG thumbnail of the first page's content, ~400 px wide. Null when the page is empty. */
export async function renderThumbnail(doc: FacetDoc): Promise<Blob | null> {
  const page = doc.getPages()[0];
  if (!page) return null;
  const b = pageContentBounds(doc, page.id);
  if (!b || b.width <= 0 || b.height <= 0) return null;
  // wait for image fills so the thumbnail is not full of placeholders
  const assetIds = new Set<string>();
  for (const id of doc.getDescendantIds(page.id))
    for (const f of doc.getNode(id)?.fills ?? []) if (f.type === 'image') assetIds.add(f.assetId);
  await Promise.all([...assetIds].map((a) => loadImage(a)));
  const pad = Math.max(b.width, b.height) * 0.04;
  const w = THUMB_WIDTH;
  const scale = w / (b.width + pad * 2);
  const h = Math.max(1, Math.min(Math.round((b.height + pad * 2) * scale), 1200));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  renderScene(ctx, doc, [page.id], {
    matrix: [scale, 0, 0, scale, (pad - b.x) * scale, (pad - b.y) * scale],
    background: page.backgroundColor ?? '#f5f5f5',
  });
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

/**
 * Starts debounced autosave of local changes. Returns a stop function (which also flushes).
 * Updates `saveStatus` in the editor store.
 */
export function startAutosave(doc: FacetDoc, fileId: string): () => void {
  const id = encodeURIComponent(fileId);
  let saved = Y.encodeStateVector(doc.ydoc);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight = false;
  let dirty = false;
  let retryMs = 1000;
  let lastThumb = 0;
  let thumbTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  // Yjs delta updates always carry the whole delete set, so "nothing to save" cannot be detected by
  // the update size once anything was deleted. Count document updates instead.
  let seq = 0;
  let savedSeq = 0;
  const onUpdate = () => {
    seq++;
  };
  doc.ydoc.on('update', onUpdate);
  const setStatus = (s: SaveStatus) => {
    if (useEditor.getState().saveStatus !== s) useEditor.getState().setSaveStatus(s);
  };
  setStatus('saved');

  const pendingUpdate = (): { update: Uint8Array; sv: Uint8Array; seq: number } | null => {
    if (seq === savedSeq) return null;
    const sv = Y.encodeStateVector(doc.ydoc);
    const update = Y.encodeStateAsUpdate(doc.ydoc, saved);
    return { update, sv, seq };
  };

  const scheduleThumb = () => {
    if (thumbTimer || stopped) return;
    const wait = Math.max(0, lastThumb + THUMB_INTERVAL_MS - Date.now());
    thumbTimer = setTimeout(async () => {
      thumbTimer = null;
      lastThumb = Date.now();
      try {
        const blob = await renderThumbnail(doc);
        if (blob) await api.put(`/files/${id}/thumbnail`, blob);
      } catch (e) {
        console.warn('thumbnail upload failed', e);
      }
    }, wait);
  };

  const save = async () => {
    timer = null;
    if (inflight) {
      dirty = true;
      return;
    }
    const p = pendingUpdate();
    if (!p) {
      setStatus('saved');
      return;
    }
    inflight = true;
    dirty = false;
    setStatus('saving');
    try {
      await api.put(`/files/${id}/content`, p.update);
      saved = p.sv;
      savedSeq = p.seq;
      retryMs = 1000;
      inflight = false;
      if (dirty || pendingUpdate()) schedule(DEBOUNCE_MS);
      else setStatus('saved');
      scheduleThumb();
    } catch (e) {
      inflight = false;
      const offline = !(e instanceof ApiRequestError) || e.status >= 500 || !navigator.onLine;
      if (e instanceof ApiRequestError && (e.status === 401 || e.status === 403)) {
        setStatus('error');
        return;
      }
      setStatus(offline ? 'offline' : 'error');
      schedule(retryMs);
      retryMs = Math.min(retryMs * 2, 30_000);
    }
  };

  const schedule = (ms: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void save(), ms);
  };

  /** Best-effort synchronous-ish flush (page hide): keepalive fetch survives unload. */
  const flushNow = () => {
    const p = pendingUpdate();
    if (!p || inflight) return;
    try {
      void fetch(`/api/files/${id}/content`, {
        method: 'PUT',
        headers: { 'content-type': 'application/octet-stream' },
        body: p.update as unknown as BodyInit,
        credentials: 'same-origin',
        keepalive: p.update.byteLength < 60_000,
      }).then((r) => {
        if (r.ok) {
          saved = p.sv;
          savedSeq = Math.max(savedSeq, p.seq);
          if (!pendingUpdate()) setStatus('saved');
        }
      });
    } catch {
      /* ignore */
    }
  };

  const off = doc.subscribe((ch) => {
    if (!ch.local) return;
    // comments are saved too (they live in the same Y.Doc)
    setStatus('unsaved');
    schedule(DEBOUNCE_MS);
  });
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flushNow();
  };
  const onPageHide = () => flushNow();
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (pendingUpdate() || inflight) {
      flushNow();
      e.preventDefault();
      e.returnValue = '';
    }
  };
  const onOnline = () => {
    retryMs = 1000;
    if (pendingUpdate()) schedule(0);
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('online', onOnline);

  return () => {
    off();
    doc.ydoc.off('update', onUpdate);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('online', onOnline);
    if (timer) clearTimeout(timer);
    if (thumbTimer) clearTimeout(thumbTimer);
    flushNow();
    stopped = true;
  };
}
