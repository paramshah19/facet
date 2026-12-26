// Prototype viewer: /proto/:fileId?frame=<id>. Plays interactions on a canvas, follows live edits via sync.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { FacetDoc, FileMeta } from '@facet/shared';
import { ApiRequestError } from '../app/api';
import { loadFile } from '../editor/persistence';
import { SyncProvider } from '../collab/provider';
import { IconArrowLeft, IconRestart } from '../collab/icons';
import { listScreens } from './engine';
import { Player } from './player';
import './prototype.css';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; doc: FacetDoc; file: FileMeta }
  | { status: 'error'; message: string };

export default function PrototypeViewer() {
  const { fileId } = useParams<{ fileId: string }>();
  const [search] = useSearchParams();
  const requested = search.get('frame');
  const [load, setLoad] = useState<Load>({ status: 'loading' });

  useEffect(() => {
    if (!fileId) return;
    let cancelled = false;
    let loaded: FacetDoc | null = null;
    setLoad({ status: 'loading' });
    loadFile(fileId).then(
      ({ file, doc }) => {
        if (cancelled) {
          doc.destroy();
          return;
        }
        loaded = doc;
        setLoad({ status: 'ready', doc, file });
      },
      (e: unknown) => {
        if (cancelled) return;
        const gone = e instanceof ApiRequestError && (e.status === 404 || e.status === 403);
        setLoad({ status: 'error', message: gone ? 'This prototype does not exist, or you do not have access.' : 'The server could not be reached.' });
      },
    );
    return () => {
      cancelled = true;
      loaded?.destroy();
    };
  }, [fileId]);

  // live updates: a read-only sync connection (nothing is published, nothing is saved from here)
  const doc = load.status === 'ready' ? load.doc : null;
  useEffect(() => {
    if (!doc || !fileId) return;
    const provider = new SyncProvider(doc.ydoc, fileId, { httpFallbackMs: 0 });
    provider.connect();
    return () => provider.destroy();
  }, [doc, fileId]);

  useEffect(() => {
    if (load.status === 'ready') document.title = `${load.file.name} – Prototype`;
    return () => {
      document.title = 'Facet';
    };
  }, [load]);

  if (load.status === 'loading')
    return (
      <main className="proto-state" role="status" aria-live="polite">
        Loading prototype…
      </main>
    );
  if (load.status === 'error')
    return (
      <main className="proto-state" role="alert">
        <p>{load.message}</p>
        <Link to="/" className="proto-link">
          Back to files
        </Link>
      </main>
    );
  return <Stage doc={load.doc} file={load.file} requested={requested} />;
}

function Stage({ doc, file, requested }: { doc: FacetDoc; file: FileMeta; requested: string | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<Player | null>(null);
  const [, bump] = useState(0);
  const [hints, setHints] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = useCallback(() => {
    setHints(true);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHints(false), 800);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const player = new Player(
      canvas,
      doc,
      {
        onChange: () => bump((n) => n + 1),
        openUrl: (url) => window.open(url, '_blank', 'noopener,noreferrer'),
        onMiss: flash,
      },
      requested,
    );
    playerRef.current = player;
    const ro = new ResizeObserver(() => {
      player.resize();
      bump((n) => n + 1);
    });
    ro.observe(canvas);
    bump((n) => n + 1);
    return () => {
      ro.disconnect();
      player.destroy();
      playerRef.current = null;
    };
  }, [doc, requested, flash]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      const p = playerRef.current;
      if (!p || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        p.back();
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        p.restart();
      } else if (e.key === 'Escape') {
        p.closeOverlay();
      } else if (e.key.toLowerCase() === 'h') {
        flash();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flash]);

  const player = playerRef.current;
  const screens = listScreens(doc);
  const current = player?.state.frameId ?? '';
  const rel = (e: React.PointerEvent | React.MouseEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const canEdit = file.role !== 'viewer';
  const empty = screens.length === 0;
  return (
    <div className="proto-root">
      <header className="proto-bar">
        <Link to={canEdit ? `/file/${encodeURIComponent(file.id)}` : '/'} className="proto-link" aria-label="Back to editor">
          <IconArrowLeft size={14} />
          <span>{canEdit ? 'Editor' : 'Files'}</span>
        </Link>
        <span className="proto-title">{file.name}</span>
        <span className="proto-spacer" />
        <button className="proto-btn" onClick={() => player?.back()} disabled={!player?.canBack} aria-label="Back (left arrow)" title="Back (←)">
          <IconArrowLeft size={14} />
        </button>
        <button className="proto-btn" onClick={() => player?.restart()} aria-label="Restart (R)" title="Restart (R)">
          <IconRestart size={14} />
        </button>
        <label className="proto-picker">
          <span className="proto-sr">Frame</span>
          <select value={current} aria-label="Frame" onChange={(e) => player?.jumpTo(e.target.value)} disabled={empty}>
            {screens.map((g) => (
              <optgroup key={g.page.id} label={g.page.name}>
                {g.frames.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </header>
      <div className="proto-stage" ref={stageRef}>
        <canvas
          ref={canvasRef}
          className="proto-canvas"
          aria-label="Prototype"
          onPointerDown={(e) => {
            const p = rel(e);
            playerRef.current?.pointer('down', p.x, p.y);
          }}
          onClick={(e) => {
            const p = rel(e);
            playerRef.current?.pointer('click', p.x, p.y);
          }}
          onPointerMove={(e) => {
            const p = rel(e);
            const pl = playerRef.current;
            if (!pl) return;
            pl.pointer('move', p.x, p.y);
            e.currentTarget.style.cursor = pl.cursorAt(p.x, p.y);
          }}
        />
        {hints && player && (
          <div className="proto-hints" aria-hidden="true">
            {player.hotspots().map((r, i) => (
              <span key={i} style={{ left: r.x, top: r.y, width: r.width, height: r.height }} />
            ))}
          </div>
        )}
        {empty && <p className="proto-empty">This file has no frames to preview yet. Draw a frame in the editor.</p>}
      </div>
      <footer className="proto-foot">
        <span>Click to interact</span>
        <span>← back</span>
        <span>R restart</span>
        <span>H show hotspots</span>
      </footer>
    </div>
  );
}
