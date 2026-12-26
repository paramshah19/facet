// The board screen (/board/:fileId): loads the file, syncs it, and lays the FigJam-style chrome over the canvas.
import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ApiRequestError } from '../app/api';
import { CommentsPanel, useCollaboration } from '../collab';
import { loadFile, startAutosave } from '../editor/persistence';
import { zoomToFit } from '../editor/engine/actions';
import { useEditor } from '../editor/state/store';
import { useBoardUi } from './ui/boardUi';
import { BottomToolbar } from './ui/BottomToolbar';
import { ContextToolbar } from './ui/ContextToolbar';
import { ShapePicker } from './ui/ShapePicker';
import { ShortcutsDialog } from './ui/ShortcutsDialog';
import { TopLeftPill, TopRightPill } from './ui/TopPills';
import { ZoomControls } from './ui/ZoomControls';
import './board.css';

// The Board engine owns BoardCanvas.tsx. Until it exists a placeholder canvas stands in.
const canvasModules = import.meta.glob('./BoardCanvas.tsx');
const BoardCanvas: ComponentType | null = canvasModules['./BoardCanvas.tsx']
  ? lazy(async () => {
      const mod = (await canvasModules['./BoardCanvas.tsx']()) as { default?: ComponentType; BoardCanvas?: ComponentType };
      return { default: (mod.default ?? mod.BoardCanvas) as ComponentType };
    })
  : null;

/** Stand-in canvas: dot grid, tracks its own size into the store. */
function PlaceholderCanvas() {
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('.jam-canvas');
    if (!el) return;
    const ro = new ResizeObserver(() => useEditor.getState().set({ canvasSize: { width: el.clientWidth, height: el.clientHeight } }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div className="jam-placeholder" data-testid="placeholder-canvas" />;
}

type Load = { status: 'loading' } | { status: 'ready' } | { status: 'error'; message: string; notFound: boolean };

export default function BoardPage() {
  const { fileId } = useParams<{ fileId: string }>();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const doc = useEditor((s) => s.doc);
  const file = useEditor((s) => s.file);
  const commentsOpen = useBoardUi((s) => s.commentsOpen);
  const collab = useCollaboration(doc, fileId ?? null);
  const usingCollab = collab !== null;

  useEffect(() => {
    if (!fileId) return;
    let cancelled = false;
    setLoad({ status: 'loading' });
    useEditor.getState().set({ saveStatus: 'loading' });
    loadFile(fileId).then(
      ({ file, doc }) => {
        if (cancelled) {
          doc.destroy();
          return;
        }
        useEditor.getState().setDoc(doc, file);
        useEditor.getState().set({ saveStatus: 'saved', tool: 'move', contextMenu: null, renamingId: null });
        setLoad({ status: 'ready' });
      },
      (e: unknown) => {
        if (cancelled) return;
        setLoad({
          status: 'error',
          notFound: e instanceof ApiRequestError && (e.status === 404 || e.status === 403),
          message: e instanceof ApiRequestError ? e.message : 'The server could not be reached.',
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fileId]);

  // re-render on every document change; fit the board once the canvas has a size
  useEffect(() => {
    if (!doc) return;
    const off = doc.subscribe(() => useEditor.setState({ docVersion: doc.version }));
    requestAnimationFrame(() => zoomToFit());
    return off;
  }, [doc]);

  // debugging / e2e hook (development builds only)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __facet?: Record<string, unknown> };
    w.__facet = {
      ...(w.__facet ?? {}),
      store: useEditor,
      boardUi: useBoardUi,
      summary: () => {
        const st = useEditor.getState();
        if (!st.doc || !st.pageId) return null;
        const d = st.doc;
        return d.getDescendantIds(st.pageId).map((id) => {
          const n = d.getNode(id)!;
          return { id, type: n.type, name: n.name, x: n.x, y: n.y, w: n.width, h: n.height, text: n.characters };
        });
      },
    };
  }, []);

  // HTTP autosave unless realtime collaboration owns persistence
  useEffect(() => {
    if (!doc || !fileId || usingCollab) return;
    return startAutosave(doc, fileId);
  }, [doc, fileId, usingCollab]);

  // release the document on leave (declared last so it runs after autosave flushes)
  useEffect(
    () => () => {
      const st = useEditor.getState();
      const d = st.doc;
      st.setDoc(null);
      d?.destroy();
    },
    [fileId],
  );

  useEffect(() => {
    if (file) document.title = `${file.name} – Facet`;
    return () => {
      document.title = 'Facet';
    };
  }, [file?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  if (load.status === 'error') {
    return (
      <main className="jam jam-state" role="alert">
        <h1>{load.notFound ? 'Board not found' : 'Could not open this board'}</h1>
        <p>{load.notFound ? 'It may have been deleted, or you may not have access.' : load.message}</p>
        <Link to="/" className="jam-pill-btn">
          Back to files
        </Link>
      </main>
    );
  }
  if (load.status === 'loading' || !doc) {
    return (
      <main className="jam jam-state" role="status" aria-live="polite">
        <div className="jam-spinner" aria-hidden="true" />
        <p>Opening board…</p>
      </main>
    );
  }
  // design files open in the editor
  if (file && file.kind === 'design') return <Navigate to={`/file/${encodeURIComponent(file.id)}`} replace />;

  return (
    <div className="jam" data-testid="board-root">
      <div className="jam-canvas">
        {BoardCanvas ? (
          <Suspense fallback={<PlaceholderCanvas />}>
            <BoardCanvas />
          </Suspense>
        ) : (
          <PlaceholderCanvas />
        )}
      </div>
      <TopLeftPill />
      <TopRightPill />
      {commentsOpen && (
        <aside className="jam-comments" aria-label="Comments">
          <CommentsPanel />
        </aside>
      )}
      <ContextToolbar />
      <ShapePicker />
      <BottomToolbar />
      <ZoomControls />
      <ShortcutsDialog />
    </div>
  );
}
