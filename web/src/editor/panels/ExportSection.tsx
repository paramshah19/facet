// Export section of the properties panel: per-node export presets plus "Export <name>" buttons.
import { useState } from 'react';
import type { ExportSetting, SceneNode } from '@facet/shared';
import { downloadBlob, exportFileName, exportNodes, type ExportFormat } from '../export';
import { Section, IconButton, NumberField, Select, TextField } from './controls';
import { MIXED, type PanelContext } from './hooks';
import { IcMinus, IcPlus } from './icons';

const FORMATS: { value: ExportFormat; label: string }[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpg', label: 'JPG' },
  { value: 'svg', label: 'SVG' },
  { value: 'pdf', label: 'PDF' },
];

const DEFAULT_SETTING: ExportSetting = { format: 'png', scale: 1, suffix: '' };

/** Runs every export of the given nodes/settings and downloads each file. */
export async function runExports(
  doc: PanelContext['doc'],
  pageId: string,
  nodes: SceneNode[],
  settingsFor: (n: SceneNode) => ExportSetting[],
): Promise<number> {
  let count = 0;
  for (const n of nodes) {
    for (const s of settingsFor(n)) {
      const blob = await exportNodes(doc, pageId, [n.id], { format: s.format, scale: s.scale });
      downloadBlob(blob, exportFileName(n.name, s.format, s.suffix));
      count++;
    }
  }
  return count;
}

export function ExportSection({ ctx }: { ctx: PanelContext }) {
  const { nodes, doc, pageId, readOnly } = ctx;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = nodes[0];
  // presets are edited together; with different presets across nodes the first node's list is shown
  const settings = first?.exportSettings ?? [];

  const setSettings = (fn: (s: ExportSetting[]) => ExportSetting[]) =>
    ctx.update((n) => ({ exportSettings: fn(n.exportSettings ?? []) }), 'start');
  const patch = (i: number, p: Partial<ExportSetting>) => setSettings((s) => s.map((e, j) => (j === i ? { ...e, ...p } : e)));

  const effective = (n: SceneNode) => (n.exportSettings?.length ? n.exportSettings : [DEFAULT_SETTING]);
  const label = nodes.length === 1 ? `Export ${first.name}` : `Export ${nodes.length} layers`;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await runExports(doc, pageId, nodes, effective);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="Export"
      empty={!settings.length}
      actions={
        <IconButton label="Add export setting" disabled={readOnly} onClick={() => setSettings((s) => [...s, { ...DEFAULT_SETTING, scale: s.length ? s[s.length - 1].scale + 1 : 1, suffix: s.length ? `@${s.length + 1}x` : '' }])}>
          <IcPlus />
        </IconButton>
      }
    >
      {settings.map((s, i) => (
        <div className="pp-export-row" key={i}>
          <NumberField
            label="Export scale"
            value={s.format === 'svg' || s.format === 'pdf' ? MIXED : s.scale}
            min={0.5}
            max={4}
            step={0.5}
            suffix="x"
            precision={2}
            disabled={readOnly || s.format === 'svg' || s.format === 'pdf'}
            onChange={(f) => patch(i, { scale: f(s.scale) })}
          />
          <TextField label="File name suffix" value={s.suffix} placeholder="Suffix" disabled={readOnly} onCommit={(v) => patch(i, { suffix: v })} />
          <Select label="Export format" value={s.format} options={FORMATS} onChange={(v) => patch(i, { format: v })} disabled={readOnly} />
          <IconButton label="Remove export setting" disabled={readOnly} onClick={() => setSettings((all) => all.filter((_, j) => j !== i))}>
            <IcMinus />
          </IconButton>
        </div>
      ))}
      {error && (
        <div className="pp-error" role="alert">
          {error}
        </div>
      )}
      {settings.length > 0 && (
        <button type="button" className="pp-btn" disabled={busy} onClick={() => void run()}>
          {busy ? 'Exporting…' : label}
        </button>
      )}
    </Section>
  );
}

/** Page-level export (nothing selected): exports every top-level node as one image. */
export function PageExport({ ctx }: { ctx: Pick<PanelContext, 'doc' | 'pageId'> }) {
  const { doc, pageId } = ctx;
  const [format, setFormat] = useState<ExportFormat>('png');
  const [scale, setScale] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const page = doc.getNode(pageId);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const blob = await exportNodes(doc, pageId, [], { format, scale });
      downloadBlob(blob, exportFileName(page?.name ?? 'Page', format, ''));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Export">
      <div className="pp-export-row">
        <NumberField label="Export scale" value={scale} min={0.5} max={4} step={0.5} suffix="x" disabled={format === 'svg' || format === 'pdf'} onChange={(f) => setScale(f(scale))} />
        <Select label="Export format" value={format} options={FORMATS} onChange={setFormat} />
      </div>
      {error && (
        <div className="pp-error" role="alert">
          {error}
        </div>
      )}
      <button type="button" className="pp-btn" disabled={busy} onClick={() => void run()}>
        {busy ? 'Exporting…' : `Export ${page?.name ?? 'page'}`}
      </button>
    </Section>
  );
}
