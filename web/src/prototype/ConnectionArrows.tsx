// Prototype connection arrows: from each layer with a navigate/overlay interaction to its destination
// frame, plus a badge on the page's flow starting frame. Drawn in screen space over the canvas.
import { transformRect, type FacetDoc, type Rect } from '@facet/shared';
import { pageToScreen } from '../editor/engine/viewport';
import { useEditor } from '../editor/state/store';
import './prototype.css';

function toScreen(doc: FacetDoc, id: string, vp: { x: number; y: number; zoom: number }): Rect | null {
  const n = doc.getNode(id);
  if (!n) return null;
  const r = transformRect(doc.getWorldMatrix(id), { x: 0, y: 0, width: n.width, height: n.height });
  const a = pageToScreen(vp, { x: r.x, y: r.y });
  return { x: a.x, y: a.y, width: r.width * vp.zoom, height: r.height * vp.zoom };
}

export function ConnectionArrows({ doc }: { doc: FacetDoc }) {
  const vp = useEditor((s) => s.viewport);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  useEditor((s) => s.docVersion);
  if (!pageId) return null;

  const arrows: { key: string; d: string; selected: boolean; tx: number; ty: number }[] = [];
  for (const id of doc.getDescendantIds(pageId)) {
    const n = doc.getNode(id);
    if (!n?.interactions?.length) continue;
    const src = toScreen(doc, id, vp);
    if (!src) continue;
    for (const it of n.interactions) {
      if ((it.action !== 'navigate' && it.action !== 'open-overlay') || !it.destinationId) continue;
      if (doc.getPageOf(it.destinationId)?.id !== pageId) continue;
      const dst = toScreen(doc, it.destinationId, vp);
      if (!dst) continue;
      // leave from the right edge when the target is to the right, otherwise from the bottom edge
      const right = dst.x >= src.x + src.width;
      const sx = right ? src.x + src.width : src.x + src.width / 2;
      const sy = right ? src.y + src.height / 2 : src.y + src.height;
      const tx = right ? dst.x : dst.x + dst.width / 2;
      const ty = right ? dst.y + dst.height / 2 : dst.y;
      const k = Math.max(40, Math.abs(right ? tx - sx : ty - sy) / 2);
      const d = right
        ? `M${sx},${sy} C${sx + k},${sy} ${tx - k},${ty} ${tx},${ty}`
        : `M${sx},${sy} C${sx},${sy + k} ${tx},${ty - k} ${tx},${ty}`;
      arrows.push({ key: `${id}:${it.id}`, d, selected: selection.includes(id), tx, ty });
    }
  }
  const page = doc.getNode(pageId);
  const start = page?.flowStartId ? toScreen(doc, page.flowStartId, vp) : null;
  return (
    <>
      <svg className="proto-arrows" aria-hidden="true">
        <defs>
          <marker id="proto-arrowhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M1 1 9 5 1 9z" fill="var(--accent)" />
          </marker>
        </defs>
        {arrows.map((a) => (
          <path
            key={a.key}
            data-testid="proto-arrow"
            d={a.d}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={a.selected ? 2.5 : 1.5}
            strokeOpacity={a.selected ? 1 : 0.6}
            markerEnd="url(#proto-arrowhead)"
          />
        ))}
      </svg>
      {start && (
        <span className="proto-flow-badge" data-testid="flow-start" style={{ transform: `translate(${start.x}px, ${start.y - 22}px)` }}>
          ▶ Flow start
        </span>
      )}
    </>
  );
}
