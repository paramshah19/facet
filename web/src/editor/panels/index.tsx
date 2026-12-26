// Design tools integration slot. Keep these export names stable: PropertiesPanel, AssetsPanel, DesignToolsRuntime.
import { useEffect } from 'react';
import './Panels.css';
import { registerCommands, runCommand, type Command } from '../commands';
import { createComponent, createInstance, detachInstance, isTopLevelInstance, resetInstance } from '../components/components';
import { downloadBlob, exportFileName, exportNodes } from '../export';
import { addAutoLayout, removeAutoLayout } from '../layout/addAutoLayout';
import { isAutoLayoutFrame } from '../layout/autoLayout';
import { editor, useEditor } from '../state/store';
import { runExports, ExportSection, PageExport } from './ExportSection';
import { type PanelContext, useSelectionNodes } from './hooks';
import { IcGoTo, IcReset, IcDetach } from './icons';
import { PaintList } from './PaintList';
import { attachDesignRuntime } from './runtime';
import { AlignmentRow, AutoLayoutSection, EffectsSection, FrameSection, LayerSection, PageBackground, StrokeOptions, TextSection, TransformSection } from './sections';
import { IconButton, Section } from './controls';

export { AssetsPanel } from './AssetsPanel';

function ComponentSection({ ctx }: { ctx: PanelContext }) {
  const { nodes, doc, readOnly } = ctx;
  const instances = nodes.filter((n) => isTopLevelInstance(n));
  const comps = nodes.filter((n) => n.type === 'component');
  if (!instances.length && !comps.length) return null;
  const first = instances[0];
  const main = first ? doc.getNode(first.componentId!) : undefined;
  return (
    <Section title={instances.length ? 'Instance' : 'Component'}>
      {first && (
        <div className="pp-hint">{main ? `Main component: ${main.name}` : 'Main component was deleted.'}</div>
      )}
      <div className="pp-row">
        {instances.length > 0 && (
          <>
            <button type="button" className="pp-btn" disabled={!main} onClick={() => goToMain(first.id)} title="Go to main component">
              <IcGoTo size={12} /> Go to main
            </button>
            <IconButton label="Reset overrides" disabled={readOnly} onClick={() => resetSelected()}>
              <IcReset />
            </IconButton>
            <IconButton label="Detach instance" disabled={readOnly} onClick={() => detachSelected()}>
              <IcDetach />
            </IconButton>
          </>
        )}
      </div>
    </Section>
  );
}

/** Right panel "Design" tab for the current selection (or page settings when nothing is selected). */
export function PropertiesPanel() {
  const ctx = useSelectionNodes();
  if (!ctx) return <div className="pp-root"><div className="pp-empty-selection">No file open.</div></div>;
  const { nodes, readOnly } = ctx;
  if (!nodes.length) {
    return (
      <div className="pp-root" aria-label="Design properties">
        <PageBackground pageId={ctx.pageId} />
        <PageExport ctx={ctx} />
      </div>
    );
  }
  const single = nodes.length === 1 ? nodes[0] : null;
  const hasText = nodes.every((n) => n.type === 'text');
  return (
    <div className="pp-root" aria-label="Design properties">
      <div className="pp-header">
        <span className="pp-header-name">{single ? single.name : `${nodes.length} layers`}</span>
        {single && <span className="pp-muted">{single.type}</span>}
        {readOnly && <span className="pp-muted">View only</span>}
      </div>
      <AlignmentRow ctx={ctx} />
      <ComponentSection ctx={ctx} />
      <TransformSection ctx={ctx} />
      <FrameSection ctx={ctx} />
      <AutoLayoutSection ctx={ctx} />
      <LayerSection ctx={ctx} />
      {hasText && <TextSection ctx={ctx} />}
      <PaintList ctx={ctx} prop="fills" title="Fill" />
      <PaintList ctx={ctx} prop="strokes" title="Stroke" />
      <StrokeOptions ctx={ctx} />
      <EffectsSection ctx={ctx} />
      <ExportSection ctx={ctx} />
    </div>
  );
}

// ---------------- commands ----------------

function selectedNodes() {
  const s = useEditor.getState();
  return { doc: s.doc, pageId: s.pageId, ids: s.selection, readOnly: s.readOnly };
}

const canEdit = () => {
  const s = useEditor.getState();
  return !!s.doc && !s.readOnly;
};

function goToMain(instanceId: string) {
  const doc = editor.get().doc;
  const inst = doc?.getNode(instanceId);
  const main = inst?.componentId ? doc?.getNode(inst.componentId) : undefined;
  if (!doc || !main) return;
  let page = doc.getNode(main.id);
  while (page && page.type !== 'page') page = page.parentId ? doc.getNode(page.parentId) : undefined;
  const st = editor.get();
  if (page && page.id !== st.pageId) st.setPage(page.id);
  editor.get().setSelection([main.id]);
  runCommand('view.zoomSelection');
}

function detachSelected() {
  const { doc, ids } = selectedNodes();
  if (!doc) return;
  doc.stopCapturing();
  doc.transact(() => {
    for (const id of ids) if (isTopLevelInstance(doc.getNode(id))) detachInstance(doc, id);
  });
}

function resetSelected() {
  const { doc, ids } = selectedNodes();
  if (!doc) return;
  doc.stopCapturing();
  doc.transact(() => {
    for (const id of ids) if (isTopLevelInstance(doc.getNode(id))) resetInstance(doc, id);
  });
}

const hasInstance = () => {
  const { doc, ids } = selectedNodes();
  return canEdit() && !!doc && ids.some((id) => isTopLevelInstance(doc.getNode(id)));
};

export const designCommands: Command[] = [
  {
    id: 'layout.add',
    label: 'Add auto layout',
    group: 'layout',
    shortcut: 'Shift+A',
    contextMenu: true,
    enabled: () => canEdit() && selectedNodes().ids.length > 0,
    run: () => {
      const { doc, ids } = selectedNodes();
      if (!doc) return;
      doc.stopCapturing();
      const id = addAutoLayout(doc, ids);
      if (id) editor.get().setSelection([id]);
    },
  },
  {
    id: 'layout.remove',
    label: 'Remove auto layout',
    group: 'layout',
    enabled: () => {
      const { doc, ids } = selectedNodes();
      return canEdit() && !!doc && ids.some((id) => isAutoLayoutFrame(doc.getNode(id)));
    },
    run: () => {
      const { doc, ids } = selectedNodes();
      if (!doc) return;
      doc.stopCapturing();
      doc.transact(() => {
        for (const id of ids) if (isAutoLayoutFrame(doc.getNode(id))) removeAutoLayout(doc, id);
      });
    },
  },
  {
    id: 'component.create',
    label: 'Create component',
    group: 'component',
    shortcut: 'Mod+Alt+K',
    contextMenu: true,
    enabled: () => canEdit() && selectedNodes().ids.length > 0,
    run: () => {
      const { doc, ids } = selectedNodes();
      if (!doc) return;
      doc.stopCapturing();
      const id = createComponent(doc, ids);
      if (id) editor.get().setSelection([id]);
    },
  },
  {
    id: 'component.instance',
    label: 'Create instance',
    group: 'component',
    contextMenu: true,
    enabled: () => {
      const { doc, ids } = selectedNodes();
      return canEdit() && !!doc && ids.length === 1 && doc.getNode(ids[0])?.type === 'component';
    },
    run: () => {
      const { doc, ids, pageId } = selectedNodes();
      const comp = doc?.getNode(ids[0] ?? '');
      if (!doc || !comp || !pageId) return;
      const parentId = comp.parentId ?? pageId;
      doc.stopCapturing();
      const inst = createInstance(doc, comp.id, parentId, comp.x + comp.width + 40, comp.y);
      if (inst) editor.get().setSelection([inst]);
    },
  },
  { id: 'component.detach', label: 'Detach instance', group: 'component', shortcut: 'Mod+Alt+B', contextMenu: true, enabled: hasInstance, run: detachSelected },
  { id: 'component.reset', label: 'Reset all overrides', group: 'component', contextMenu: true, enabled: hasInstance, run: resetSelected },
  {
    id: 'component.go-to-main',
    label: 'Go to main component',
    group: 'component',
    contextMenu: true,
    enabled: () => {
      const { doc, ids } = selectedNodes();
      return !!doc && ids.length === 1 && isTopLevelInstance(doc.getNode(ids[0]));
    },
    run: () => goToMain(selectedNodes().ids[0]),
  },
  {
    id: 'export.selection',
    label: 'Export selection…',
    group: 'file',
    shortcut: 'Mod+Shift+E',
    enabled: () => !!selectedNodes().doc,
    run: async () => {
      const { doc, pageId, ids } = selectedNodes();
      if (!doc || !pageId) return;
      if (!ids.length) {
        const blob = await exportNodes(doc, pageId, [], { format: 'png', scale: 1 });
        downloadBlob(blob, exportFileName(doc.getNode(pageId)?.name ?? 'Page', 'png'));
        return;
      }
      const nodes = ids.map((id) => doc.getNode(id)).filter((n): n is NonNullable<typeof n> => !!n);
      await runExports(doc, pageId, nodes, (n) => (n.exportSettings?.length ? n.exportSettings : [{ format: 'png', scale: 1, suffix: '' }]));
    },
  },
  {
    id: 'export.png-quick',
    label: 'Quick export as PNG',
    group: 'file',
    enabled: () => !!selectedNodes().doc,
    run: async () => {
      const { doc, pageId, ids } = selectedNodes();
      if (!doc || !pageId) return;
      const blob = await exportNodes(doc, pageId, ids, { format: 'png', scale: 2 });
      const name = ids.length === 1 ? doc.getNode(ids[0])?.name : ids.length ? 'Selection' : doc.getNode(pageId)?.name;
      downloadBlob(blob, exportFileName(name ?? 'Export', 'png', '@2x'));
    },
  },
];

/** Mounted once by EditorPage; runs background behaviours (auto-layout, component sync) and registers commands. */
export function DesignToolsRuntime() {
  const doc = useEditor((s) => s.doc);
  useEffect(() => registerCommands(designCommands), []);
  useEffect(() => {
    if (!doc) return;
    return attachDesignRuntime(doc, { trackPointer: true });
  }, [doc]);
  return null;
}
