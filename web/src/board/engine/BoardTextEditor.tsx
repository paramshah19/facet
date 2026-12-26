// Inline editing for shape / sticky text, connector labels and section titles. A transparent
// textarea laid over the node with the canvas transform, so text lands exactly where it is drawn.
// (Plain text nodes use the design TextEditor.)
import { useLayoutEffect, useRef } from 'react';
import { multiply, DEFAULT_TEXT_STYLE, type SceneNode, type TextStyleProps } from '@facet/shared';
import { useEditor } from '../../editor/state/store';
import { viewMatrix } from '../../editor/engine/viewport';
import { lineHeightPx } from '../../editor/engine/text';
import { connectorGeometry, pointAtFraction } from './connectors';
import { labelRect } from './draw';
import { TAB_FONT_SIZE, TAB_HEIGHT, sectionTabRect } from './sections';

export const BOARD_TEXT_TYPES = new Set(['shape', 'sticky', 'connector', 'section']);

export function BoardTextEditor() {
  const id = useEditor((s) => s.editingTextId);
  const doc = useEditor((s) => s.doc);
  const n = doc && id ? doc.getNode(id) : undefined;
  if (!doc || !id || !n || !BOARD_TEXT_TYPES.has(n.type)) return null;
  return <Inner key={id} id={id} />;
}

function Inner({ id }: { id: string }) {
  const doc = useEditor((s) => s.doc)!;
  const viewport = useEditor((s) => s.viewport);
  useEditor((s) => s.docVersion);
  const ref = useRef<HTMLTextAreaElement>(null);
  const closing = useRef(false);
  const saved = useRef<number | null>(null);
  const node = doc.getNode(id);

  const fit = () => {
    const ta = ref.current;
    if (!ta) return;
    ta.style.height = '0px';
    ta.style.height = `${ta.scrollHeight}px`;
  };

  useLayoutEffect(() => {
    const ta = ref.current;
    const n = doc.getNode(id);
    if (!ta || !n) return;
    const current = n.type === 'section' ? n.name : n.characters ?? '';
    // existing text starts its own undo step; a just-created empty node joins its creation step
    if (current !== '' && n.type !== 'section') doc.stopCapturing();
    if (n.type === 'section') doc.stopCapturing();
    saved.current = doc.undoManager.captureTimeout;
    doc.undoManager.captureTimeout = 1e9;
    ta.focus();
    if (ta.value) ta.select();
    else ta.setSelectionRange(0, 0);
    fit();
    return () => {
      // (React StrictMode runs this cleanup once at mount in dev, so the undo step is closed in commit)
      if (saved.current !== null) doc.undoManager.captureTimeout = saved.current;
    };
  }, [doc, id]);

  if (!node) return null;
  const isSection = node.type === 'section';
  const isConnector = node.type === 'connector';
  const st: TextStyleProps = { ...DEFAULT_TEXT_STYLE, ...(node.textStyle ?? {}) };
  if (st.fontFamily === 'Inter') st.fontFamily = 'Inter Variable';
  const view = viewMatrix(viewport);
  let W = multiply(view, doc.getWorldMatrix(id));
  let box: { x: number; y: number; width: number; height: number };
  let fontSize = st.fontSize;
  let weight = Math.max(st.fontWeight, 500);
  let align: TextStyleProps['textAlign'] = st.textAlign;
  let vAlign: TextStyleProps['verticalAlign'] = st.verticalAlign;
  if (isSection) {
    box = { ...sectionTabRect(node), height: TAB_HEIGHT };
    box.width = Math.max(box.width, 120);
    fontSize = TAB_FONT_SIZE;
    weight = 600;
    align = 'left';
    vAlign = 'middle';
  } else if (isConnector) {
    const g = connectorGeometry(doc, node);
    const p = pointAtFraction(g.polyline, node.labelPosition ?? 0.5).point;
    W = view;
    box = { x: p.x - 80, y: p.y - 14, width: 160, height: 28 };
    fontSize = 14;
    align = 'center';
    vAlign = 'middle';
  } else {
    box = labelRect(node);
  }
  const lh = lineHeightPx({ ...st, fontSize });
  const justify = vAlign === 'middle' ? 'center' : vAlign === 'bottom' ? 'flex-end' : 'flex-start';

  const commit = () => {
    if (closing.current) return;
    closing.current = true;
    const text = ref.current?.value ?? '';
    const cur = doc.getNode(id);
    if (cur) {
      if (cur.type === 'section') {
        const name = text.replace(/\s+/g, ' ').trim();
        if (name && name !== cur.name) doc.updateNode(id, { name });
      } else if (text !== (cur.characters ?? '')) doc.updateNode(id, { characters: text });
    }
    doc.stopCapturing();
    useEditor.getState().set({ editingTextId: null });
  };

  return (
    <div
      className="bd-text-box"
      data-board-text-editor
      style={{
        transform: `matrix(${W[0]}, ${W[1]}, ${W[2]}, ${W[3]}, ${W[4]}, ${W[5]}) translate(${box.x}px, ${box.y}px)`,
        width: box.width,
        height: box.height,
        justifyContent: justify,
      }}
    >
      <textarea
        ref={ref}
        className="bd-text-input"
        aria-label={isSection ? 'Section title' : 'Edit text'}
        spellCheck={false}
        rows={1}
        defaultValue={isSection ? node.name : node.characters ?? ''}
        onInput={fit}
        onChange={(e) => {
          if (useEditor.getState().readOnly) return;
          if (isSection) doc.updateNode(id, { name: e.target.value || node.name });
          else doc.updateNode(id, { characters: e.target.value });
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' || (isSection && e.key === 'Enter') || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
            e.preventDefault();
            commit();
          }
        }}
        onBlur={commit}
        style={{
          fontFamily: `"${st.fontFamily}", Inter, system-ui, sans-serif`,
          fontSize,
          fontWeight: weight,
          lineHeight: `${lh}px`,
          textAlign: align === 'justify' ? 'justify' : align,
          paddingLeft: isSection ? 8 : 0,
          color: isSection ? 'rgba(0,0,0,0.9)' : '#1e1e1e',
          background: isSection ? '#e6e6e6' : 'transparent',
        }}
      />
    </div>
  );
}

export type { SceneNode };
