// The editor screen (/file/:fileId): loads the file, wires the engine, and lays out the chrome.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiRequestError } from '../app/api';
import { CommentsPanel, useCollaboration } from '../collab';
import { PrototypePanel } from '../prototype/PrototypePanel';
import { AssetsPanel, DesignToolsRuntime, PropertiesPanel } from './panels';
import { loadFile, startAutosave } from './persistence';
import { registerEditorCommands } from './engine/editorCommands';
import { startNormalizer } from './engine/normalize';
import { zoomToFit } from './engine/actions';
import { useEditor, type LeftPanelTab, type RightPanelTab } from './state/store';
import { CanvasView } from './ui/CanvasView';
import { LayersPanel } from './ui/LayersPanel';
import { TopBar } from './ui/TopBar';
import './EditorPage.css';

type Load = { status: 'loading' } | { status: 'ready' } | { status: 'error'; message: string; notFound: boolean };

function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
}: {
  label: string;
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (t: T) => void;
}) {
  return (
    <div className="ed-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          id={`ed-tab-${t.id}`}
          aria-selected={value === t.id}
          aria-controls={`ed-tabpanel-${t.id}`}
          className="ed-tab"
          onClick={() => onChange(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export default function EditorPage() {
  const { fileId } = useParams<{ fileId: string }>();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const doc = useEditor((s) => s.doc);
  const file = useEditor((s) => s.file);
  const leftTab = useEditor((s) => s.leftTab);
  const rightTab = useEditor((s) => s.rightTab);
  const collab = useCollaboration(doc, fileId ?? null);
  const usingCollab = collab !== null;

  // commands live for the whole editor session
  useEffect(() => registerEditorCommands(), []);

  // load the file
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
        const notFound = e instanceof ApiRequestError && (e.status === 404 || e.status === 403);
        setLoad({
          status: 'error',
          notFound,
          message: e instanceof ApiRequestError ? e.message : 'The server could not be reached.',
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fileId]);

  // doc plumbing: version counter for React, derived geometry, undo history
  useEffect(() => {
    if (!doc) return;
    const set = () => useEditor.setState({ docVersion: doc.version });
    const offSub = doc.subscribe(set);
    const offNorm = startNormalizer(doc);
    // fit the page once the canvas has been measured
    requestAnimationFrame(() => zoomToFit());
    return () => {
      offSub();
      offNorm();
    };
  }, [doc]);

  // debugging / e2e hook: a compact summary of the current page (development builds only)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __facet?: unknown }).__facet = {
      store: useEditor,
      summary: () => {
        const st = useEditor.getState();
        if (!st.doc || !st.pageId) return null;
        const d = st.doc;
        return d.getDescendantIds(st.pageId).map((id) => {
          const n = d.getNode(id)!;
          const r = (v: number) => Math.round(v * 100) / 100;
          return { id, type: n.type, name: n.name, parent: d.getNode(n.parentId!)?.name, x: r(n.x), y: r(n.y), w: r(n.width), h: r(n.height), rot: r(n.rotation), text: n.characters };
        });
      },
    };
  }, []);

  // HTTP autosave unless realtime collaboration owns persistence
  useEffect(() => {
    if (!doc || !fileId || usingCollab) return;
    return startAutosave(doc, fileId);
  }, [doc, fileId, usingCollab]);

  // release the document when leaving the editor (declared last so it runs after autosave flushes)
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
      <main className="ed-state" role="alert">
        <h1>{load.notFound ? 'File not found' : 'Could not open this file'}</h1>
        <p>{load.notFound ? 'It may have been deleted, or you may not have access.' : load.message}</p>
        <Link to="/" className="ed-btn">
          Back to files
        </Link>
      </main>
    );
  }
  if (load.status === 'loading' || !doc) {
    return (
      <main className="ed-state" role="status" aria-live="polite">
        <div className="ed-spinner" aria-hidden="true" />
        <p>Opening file…</p>
      </main>
    );
  }

  const setLeft = (t: LeftPanelTab) => useEditor.getState().set({ leftTab: t });
  const setRight = (t: RightPanelTab) => useEditor.getState().set({ rightTab: t });
  return (
    <div className="ed-root">
      <TopBar collab={collab} />
      <div className="ed-body">
        <aside className="ed-panel ed-left" aria-label="Layers and assets">
          <Tabs
            label="Left panel"
            value={leftTab}
            onChange={setLeft}
            tabs={[
              { id: 'layers', label: 'Layers' },
              { id: 'assets', label: 'Assets' },
            ]}
          />
          <div className="ed-panel-body" role="tabpanel" id={`ed-tabpanel-${leftTab}`} aria-labelledby={`ed-tab-${leftTab}`}>
            {leftTab === 'layers' ? <LayersPanel /> : <AssetsPanel />}
          </div>
        </aside>
        <main className="ed-center">
          <CanvasView />
        </main>
        <aside className="ed-panel ed-right" aria-label="Properties">
          <Tabs
            label="Right panel"
            value={rightTab}
            onChange={setRight}
            tabs={[
              { id: 'design', label: 'Design' },
              { id: 'prototype', label: 'Prototype' },
              { id: 'comments', label: 'Comments' },
            ]}
          />
          <div className="ed-panel-body" role="tabpanel" id={`ed-tabpanel-${rightTab}`} aria-labelledby={`ed-tab-${rightTab}`}>
            {rightTab === 'design' ? <PropertiesPanel /> : rightTab === 'prototype' ? <PrototypePanel /> : <CommentsPanel />}
          </div>
        </aside>
      </div>
      <DesignToolsRuntime />
    </div>
  );
}
