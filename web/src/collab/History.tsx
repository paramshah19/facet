// Version history: list, save a named version, preview a snapshot read-only, restore.
// Restore is performed by the server as a Yjs update on the live document, so every connected editor
// (including this one) converges through normal sync; nothing is replaced locally.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { FacetDoc, type Version } from '@facet/shared';
import { ApiRequestError, api } from '../app/api';
import { pageContentBounds } from '../editor/persistence';
import { renderScene } from '../editor/engine/render';
import { onImageLoaded } from '../editor/engine/images';
import { fitRect } from '../editor/engine/viewport';
import { useEditor } from '../editor/state/store';
import { IconClock, IconRestart } from './icons';
import { Modal } from './Modal';
import { getProvider } from './session';
import { useCollab } from './store';

/** Draws one page of a snapshot fitted into the canvas. Read-only: it never touches the document. */
export function drawSnapshot(canvas: HTMLCanvasElement, doc: FacetDoc, pageId: string | null): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const page = pageId ? doc.getNode(pageId) : doc.getPages()[0];
  if (!page) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  const bounds = pageContentBounds(doc, page.id);
  const vp = bounds ? fitRect(bounds, w, h, 24, 1) : { x: w / 2, y: h / 2, zoom: 1 };
  renderScene(ctx, doc, [page.id], {
    matrix: [vp.zoom, 0, 0, vp.zoom, vp.x, vp.y],
    pixelRatio: dpr,
    background: page.backgroundColor ?? '#f5f5f5',
  });
}

function describe(v: Version): string {
  const when = new Date(v.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return `${when}${v.createdByName ? ` · ${v.createdByName}` : ''}`;
}

function VersionHistoryDialog({ onClose }: { onClose: () => void }) {
  const file = useEditor((s) => s.file);
  const readOnly = useEditor((s) => s.readOnly);
  const [versions, setVersions] = useState<Version[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<FacetDoc | null>(null);
  const [previewPage, setPreviewPage] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const base = file ? `/files/${encodeURIComponent(file.id)}` : '';

  const load = useCallback(async () => {
    if (!file) return;
    try {
      const res = await api.get<{ versions: Version[] }>(`${base}/versions`);
      setVersions(res.versions);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : 'The server could not be reached.');
    } finally {
      setLoading(false);
    }
  }, [file, base]);
  useEffect(() => {
    void load();
  }, [load]);

  // load the selected snapshot
  useEffect(() => {
    if (!selected || !file) {
      setSnapshot(null);
      return;
    }
    let cancelled = false;
    setConfirming(false);
    api.get<Uint8Array>(`${base}/versions/${encodeURIComponent(selected)}/content`).then(
      (bytes) => {
        if (cancelled) return;
        const d = FacetDoc.fromState(bytes);
        setSnapshot((old) => {
          old?.destroy();
          return d;
        });
        setPreviewPage(d.getPages()[0]?.id ?? null);
      },
      () => !cancelled && setError('Could not load that version.'),
    );
    return () => {
      cancelled = true;
    };
  }, [selected, file, base]);
  useEffect(() => () => snapshot?.destroy(), [snapshot]);

  // draw the preview, and redraw on resize and when images arrive
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snapshot) return;
    const draw = () => drawSnapshot(canvas, snapshot, previewPage);
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    const off = onImageLoaded(draw);
    return () => {
      ro.disconnect();
      off();
    };
  }, [snapshot, previewPage]);

  if (!file) return null;

  /** Versions and restores read stored content; make the server persist the room's pending edits first. */
  const flushRoom = async () => {
    // our own unsent edits first: wait (briefly) until the server has acknowledged them
    const t0 = Date.now();
    while (getProvider()?.unsaved && getProvider()?.status.connected && Date.now() - t0 < 2500) await new Promise((r) => setTimeout(r, 40));
    await api.post(`${base}/sync/flush`, {}).catch(() => undefined);
  };

  const saveNamed = async (e: FormEvent) => {
    e.preventDefault();
    const name = label.trim();
    if (!name) return;
    setBusy(true);
    try {
      await flushRoom();
      await api.post(`${base}/versions`, { label: name });
      setLabel('');
      await load();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not save the version.');
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await flushRoom();
      await api.post(`${base}/versions/${encodeURIComponent(selected)}/restore`);
      setDone('Restored. Everyone in the file now sees this version; the previous state was saved as “Before restore”.');
      setConfirming(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not restore the version.');
    } finally {
      setBusy(false);
    }
  };

  const current = versions.find((v) => v.id === selected);
  return (
    <Modal title="Version history" onClose={onClose} width={820} className="collab-history">
      <div className="collab-history-body">
        <div className="collab-history-side">
          {!readOnly && (
            <form className="collab-history-save" onSubmit={saveNamed}>
              <input
                data-autofocus
                value={label}
                maxLength={120}
                placeholder="Name the current version"
                aria-label="Version name"
                onChange={(e) => setLabel(e.target.value)}
              />
              <button className="collab-btn collab-btn-primary" type="submit" disabled={busy || !label.trim()}>
                Save
              </button>
            </form>
          )}
          {error && (
            <p className="collab-error" role="alert">
              {error}
            </p>
          )}
          {loading ? (
            <p className="collab-note">Loading…</p>
          ) : versions.length === 0 ? (
            <p className="collab-note">No versions yet. Save one above, or edit the file and come back later.</p>
          ) : (
            <ul className="collab-versions" aria-label="Versions">
              {versions.map((v) => (
                <li key={v.id}>
                  <button
                    className="collab-version"
                    data-testid="version-row"
                    data-active={v.id === selected}
                    data-kind={v.kind}
                    aria-pressed={v.id === selected}
                    onClick={() => {
                      setSelected(v.id);
                      setDone(null);
                    }}
                  >
                    <IconClock size={14} />
                    <span>
                      <strong>{v.label || (v.kind === 'auto' ? 'Auto-saved version' : 'Version')}</strong>
                      <span className="collab-faint">{describe(v)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="collab-history-main">
          {done && (
            <p className="collab-ok" role="status">
              {done}
            </p>
          )}
          {!selected ? (
            <div className="collab-history-empty">Select a version to preview it.</div>
          ) : (
            <>
              <div className="collab-history-bar">
                <strong>{current?.label || 'Version'}</strong>
                {snapshot && snapshot.getPages().length > 1 && (
                  <select value={previewPage ?? ''} aria-label="Page to preview" onChange={(e) => setPreviewPage(e.target.value)}>
                    {snapshot.getPages().map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}
                <span className="collab-spacer" />
                {!readOnly &&
                  (confirming ? (
                    <>
                      <span className="collab-faint">Replace the current file with this version?</span>
                      <button className="collab-btn" onClick={() => setConfirming(false)}>
                        Cancel
                      </button>
                      <button className="collab-btn collab-btn-primary" disabled={busy} onClick={() => void restore()}>
                        Restore
                      </button>
                    </>
                  ) : (
                    <button className="collab-btn" disabled={!snapshot || busy} onClick={() => setConfirming(true)}>
                      <IconRestart size={13} />
                      Restore this version
                    </button>
                  ))}
              </div>
              <canvas ref={canvasRef} className="collab-history-canvas" aria-label="Version preview (read only)" role="img" />
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function VersionHistory() {
  const open = useCollab((s) => s.historyOpen);
  if (!open) return null;
  return <VersionHistoryDialog onClose={() => useCollab.getState().set({ historyOpen: false })} />;
}
