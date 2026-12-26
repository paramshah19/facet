// Right-panel "Prototype" tab: interactions of the selected layer, the page's flow start, and Preview.
import type { FacetDoc, Interaction, InteractionAction, InteractionTrigger, TransitionType } from '@facet/shared';
import { useEditor } from '../editor/state/store';
import { IconPlay } from '../collab/icons';
import { TRANSITION_LABEL, isFrameLike, listScreens, newInteraction } from './engine';
import './prototype.css';

const TRIGGERS: { id: InteractionTrigger; label: string }[] = [
  { id: 'click', label: 'On click' },
  { id: 'hover', label: 'While hovering' },
  { id: 'press', label: 'On press' },
  { id: 'after-delay', label: 'After delay' },
];
const ACTIONS: { id: InteractionAction; label: string }[] = [
  { id: 'navigate', label: 'Navigate to' },
  { id: 'back', label: 'Back' },
  { id: 'open-overlay', label: 'Open overlay' },
  { id: 'close-overlay', label: 'Close overlay' },
  { id: 'open-url', label: 'Open link' },
];
const EASINGS: Interaction['transition']['easing'][] = ['linear', 'ease-in', 'ease-out', 'ease-in-out'];

/** Writes a node's interactions as one undo step. */
function commit(doc: FacetDoc, nodeId: string, interactions: Interaction[]): void {
  doc.stopCapturing();
  doc.transact(() => doc.updateNode(nodeId, { interactions }));
  doc.stopCapturing();
}

function InteractionCard({
  doc,
  nodeId,
  list,
  index,
  readOnly,
}: {
  doc: FacetDoc;
  nodeId: string;
  list: Interaction[];
  index: number;
  readOnly: boolean;
}) {
  const i = list[index];
  const screens = listScreens(doc);
  const patch = (p: Partial<Interaction>) => commit(doc, nodeId, list.map((x, k) => (k === index ? { ...x, ...p } : x)));
  const patchT = (p: Partial<Interaction['transition']>) => patch({ transition: { ...i.transition, ...p } });
  const needsDest = i.action === 'navigate' || i.action === 'open-overlay';
  const animated = i.action === 'navigate' || i.action === 'open-overlay' || i.action === 'back' || i.action === 'close-overlay';
  const urlBad = i.action === 'open-url' && !!i.url && !/^https?:\/\//i.test(i.url);
  return (
    <div className="proto-card" data-testid="interaction-card">
      <div className="proto-card-head">
        <span>Interaction {index + 1}</span>
        {!readOnly && (
          <button className="proto-pbtn" aria-label={`Remove interaction ${index + 1}`} onClick={() => commit(doc, nodeId, list.filter((_, k) => k !== index))}>
            Remove
          </button>
        )}
      </div>
      <label className="proto-field">
        Trigger
        <select value={i.trigger} disabled={readOnly} onChange={(e) => patch({ trigger: e.target.value as InteractionTrigger })}>
          {TRIGGERS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      {i.trigger === 'after-delay' && (
        <label className="proto-field">
          Delay (ms)
          <input
            type="number"
            min={0}
            max={60000}
            step={100}
            key={i.delayMs}
            defaultValue={i.delayMs}
            disabled={readOnly}
            onBlur={(e) => {
              const v = Math.max(0, Math.min(60000, Number(e.target.value) || 0));
              if (v !== i.delayMs) patch({ delayMs: v });
            }}
          />
        </label>
      )}
      <label className="proto-field">
        Action
        <select value={i.action} disabled={readOnly} onChange={(e) => patch({ action: e.target.value as InteractionAction })}>
          {ACTIONS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      {needsDest && (
        <label className="proto-field">
          Destination
          <select value={i.destinationId ?? ''} disabled={readOnly} onChange={(e) => patch({ destinationId: e.target.value || null })}>
            <option value="">Choose a frame…</option>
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
      )}
      {i.action === 'open-url' && (
        <label className="proto-field">
          URL
          <input
            type="url"
            key={i.url ?? ''}
            defaultValue={i.url ?? ''}
            placeholder="https://"
            aria-invalid={urlBad}
            disabled={readOnly}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v !== (i.url ?? '')) patch({ url: v || null });
            }}
          />
        </label>
      )}
      {urlBad && <p className="proto-hint">Only http and https links open in a prototype.</p>}
      {animated && (
        <>
          <label className="proto-field">
            Animation
            <select value={i.transition.type} disabled={readOnly} onChange={(e) => patchT({ type: e.target.value as TransitionType })}>
              {(Object.keys(TRANSITION_LABEL) as TransitionType[]).map((t) => (
                <option key={t} value={t} title={t === 'smart-animate' ? 'Smart animate is not available yet, so it plays as a dissolve.' : undefined}>
                  {TRANSITION_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
          {i.transition.type !== 'instant' && (
            <div className="proto-row">
              <label className="proto-field" style={{ gridTemplateColumns: '1fr' }}>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  step={50}
                  aria-label="Duration in milliseconds"
                  title="Duration (ms)"
                  key={i.transition.durationMs}
                  defaultValue={i.transition.durationMs}
                  disabled={readOnly}
                  onBlur={(e) => {
                    const v = Math.max(0, Math.min(5000, Number(e.target.value) || 0));
                    if (v !== i.transition.durationMs) patchT({ durationMs: v });
                  }}
                />
              </label>
              <select
                aria-label="Easing"
                value={i.transition.easing}
                disabled={readOnly}
                onChange={(e) => patchT({ easing: e.target.value as Interaction['transition']['easing'] })}
              >
                {EASINGS.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function PrototypePanel() {
  const doc = useEditor((s) => s.doc);
  const fileId = useEditor((s) => s.fileId);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const readOnly = useEditor((s) => s.readOnly);
  useEditor((s) => s.docVersion);
  if (!doc || !pageId || !fileId) return null;
  const page = doc.getNode(pageId);
  const frames = doc.getChildren(pageId).filter((n) => isFrameLike(n));
  const sel = selection.length === 1 ? doc.getNode(selection[0]) : undefined;
  const list = sel?.interactions ?? [];
  const startId = page?.flowStartId && doc.getNode(page.flowStartId) ? page.flowStartId : null;
  const selFrame = sel && isFrameLike(sel) && sel.parentId === pageId ? sel : null;
  const preview = (frameId: string | null) => {
    const q = frameId ? `?frame=${encodeURIComponent(frameId)}` : '';
    window.open(`/proto/${encodeURIComponent(fileId)}${q}`, '_blank', 'noopener');
  };
  const setStart = (id: string | null) => {
    doc.stopCapturing();
    doc.transact(() => doc.updateNode(pageId, { flowStartId: id }));
    doc.stopCapturing();
  };
  return (
    <div className="proto-p">
      <section aria-label="Flow">
        <h3>Flow starting point</h3>
        <select
          aria-label="Flow starting frame"
          value={startId ?? ''}
          disabled={readOnly}
          onChange={(e) => setStart(e.target.value || null)}
        >
          <option value="">None (first frame)</option>
          {frames.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <div className="proto-row" style={{ marginTop: 6 }}>
          {selFrame && !readOnly && selFrame.id !== startId && (
            <button className="proto-pbtn" onClick={() => setStart(selFrame.id)}>
              Start flow here
            </button>
          )}
          <button className="proto-pbtn proto-pbtn-primary" onClick={() => preview(selFrame?.id ?? startId)}>
            <IconPlay size={13} />
            {selFrame ? 'Preview from frame' : 'Preview'}
          </button>
        </div>
      </section>
      <section aria-label="Interactions">
        <h3>Interactions{sel ? ` · ${sel.name}` : ''}</h3>
        {!sel ? (
          <p className="proto-hint">Select one layer to see or add its interactions.</p>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            {list.length === 0 && <p className="proto-hint">No interactions yet.</p>}
            {list.map((it, k) => (
              <InteractionCard key={it.id} doc={doc} nodeId={sel.id} list={list} index={k} readOnly={readOnly} />
            ))}
            {!readOnly && (
              <button className="proto-pbtn" onClick={() => commit(doc, sel.id, [...list, newInteraction()])}>
                + Add interaction
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
