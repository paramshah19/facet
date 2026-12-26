// Inline text editing: a transparent textarea laid over the text node, transformed with the same
// matrix as the canvas so wrapping, size and position match what is rendered.
import { useLayoutEffect, useRef } from 'react';
import { multiply, type SceneNode, type TextStyleProps } from '@facet/shared';
import { useEditor } from '../state/store';
import { viewMatrix } from '../engine/viewport';
import { lineHeightPx } from '../engine/text';
import { fitTextNodes } from '../engine/normalize';
import { useDocVersion } from './hooks';

const DEFAULTS: TextStyleProps = {
  fontFamily: 'Inter Variable',
  fontSize: 16,
  fontWeight: 400,
  italic: false,
  lineHeight: 0,
  letterSpacing: 0,
  textAlign: 'left',
  verticalAlign: 'top',
  textDecoration: 'none',
  textCase: 'none',
};

function textColor(n: SceneNode): string {
  const f = n.fills?.find((p) => p.visible && p.type === 'solid');
  return f && f.type === 'solid' ? f.color : '#000000';
}

export function TextEditor() {
  const editingId = useEditor((s) => s.editingTextId);
  const doc = useEditor((s) => s.doc);
  if (!doc || !editingId || !doc.getNode(editingId)) return null;
  return <TextEditorInner key={editingId} id={editingId} />;
}

function TextEditorInner({ id }: { id: string }) {
  const doc = useEditor((s) => s.doc)!;
  const viewport = useEditor((s) => s.viewport);
  useDocVersion();
  const ref = useRef<HTMLTextAreaElement>(null);
  const closing = useRef(false);
  const savedTimeout = useRef<number | null>(null);
  const node = doc.getNode(id);

  useLayoutEffect(() => {
    const ta = ref.current;
    const n = doc.getNode(id);
    if (!ta || !n) return;
    // existing text: its own undo step; a just-created empty box joins the creation step
    if ((n.characters ?? '') !== '') doc.stopCapturing();
    savedTimeout.current = doc.undoManager.captureTimeout;
    doc.undoManager.captureTimeout = 1e9;
    ta.focus();
    if (ta.value) ta.select();
    else ta.setSelectionRange(ta.value.length, ta.value.length);
    return () => {
      if (savedTimeout.current !== null) doc.undoManager.captureTimeout = savedTimeout.current;
      doc.stopCapturing();
    };
  }, [doc, id]);


  if (!node) return null;
  const style: TextStyleProps = { ...DEFAULTS, ...(node.textStyle ?? {}) };
  const W = multiply(viewMatrix(viewport), doc.getWorldMatrix(id));
  const mode = node.textAutoResize ?? 'width';
  const lh = lineHeightPx(style);
  const width = mode === 'width' ? Math.max(node.width, 4) + 6 : node.width;
  const height = Math.max(node.height, lh);
  const wrap = mode !== 'width';

  const commit = () => {
    if (closing.current) return;
    closing.current = true;
    const ta = ref.current;
    const cur = doc.getNode(id);
    const st = useEditor.getState();
    if (cur) {
      const text = ta ? ta.value : cur.characters ?? '';
      if (text.trim() === '') {
        doc.transact(() => doc.deleteNodes([id]));
        st.set({ editingTextId: null, selection: st.selection.filter((x) => x !== id) });
        return;
      }
      const patch: Partial<SceneNode> = {};
      if (text !== cur.characters) patch.characters = text;
      // text layers are named after their content until the user renames them
      if (cur.name === 'Text') patch.name = text.replace(/\s+/g, ' ').trim().slice(0, 40);
      if (Object.keys(patch).length) doc.updateNode(id, patch);
      fitTextNodes(doc, [id]);
    }
    st.set({ editingTextId: null });
  };

  return (
    <textarea
      ref={ref}
      className="ed-text-editor"
      aria-label="Edit text"
      spellCheck={false}
      wrap={wrap ? 'soft' : 'off'}
      defaultValue={node.characters ?? ''}
      onChange={(e) => {
        if (!useEditor.getState().readOnly) doc.updateNode(id, { characters: e.target.value });
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          commit();
        }
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
      onBlur={commit}
      style={{
        transform: `matrix(${W[0]}, ${W[1]}, ${W[2]}, ${W[3]}, ${W[4]}, ${W[5]})`,
        width,
        height,
        fontFamily: `"${style.fontFamily}", Inter, system-ui, sans-serif`,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        fontStyle: style.italic ? 'italic' : 'normal',
        lineHeight: `${lh}px`,
        letterSpacing: style.letterSpacing,
        textAlign: style.textAlign === 'justify' ? 'justify' : style.textAlign,
        textTransform: style.textCase === 'upper' ? 'uppercase' : style.textCase === 'lower' ? 'lowercase' : style.textCase === 'title' ? 'capitalize' : 'none',
        textDecoration: style.textDecoration === 'underline' ? 'underline' : style.textDecoration === 'strikethrough' ? 'line-through' : 'none',
        whiteSpace: wrap ? 'pre-wrap' : 'pre',
        color: textColor(node),
        caretColor: 'var(--accent)',
      }}
    />
  );
}
