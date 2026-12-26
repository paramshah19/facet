// Shared styles (color/text/effect): create, apply, detach, rename, delete, propagate.
import { newId, type FacetDoc, type SceneNode, type SharedStyle } from '@facet/shared';

export type StyleTarget = 'fill' | 'stroke' | 'text' | 'effect';

export const STYLE_LINK_KEY = {
  fill: 'fillStyleId',
  stroke: 'strokeStyleId',
  text: 'textStyleId',
  effect: 'effectStyleId',
} as const satisfies Record<StyleTarget, keyof SceneNode>;

export function listStyles(doc: FacetDoc, kind?: SharedStyle['kind']): SharedStyle[] {
  const all = Object.values(doc.styles.toJSON() as Record<string, SharedStyle>);
  return all.filter((s) => !kind || s.kind === kind).sort((a, b) => a.name.localeCompare(b.name));
}

export function getStyle(doc: FacetDoc, id: string | null | undefined): SharedStyle | undefined {
  return id ? (doc.styles.get(id) as SharedStyle | undefined) : undefined;
}

/** The node values a style of this target would carry. */
function valuesFor(style: SharedStyle, target: StyleTarget): Partial<SceneNode> | null {
  if (target === 'fill' && style.kind === 'fill' && style.fills) return { fills: structuredClone(style.fills) };
  if (target === 'stroke' && style.kind === 'fill' && style.fills) return { strokes: structuredClone(style.fills) };
  if (target === 'text' && style.kind === 'text' && style.textStyle) return { textStyle: structuredClone(style.textStyle) };
  if (target === 'effect' && style.kind === 'effect' && style.effects) return { effects: structuredClone(style.effects) };
  return null;
}

/** Creates a style from a node's current values and links the node to it. Returns the style id. */
export function createStyleFromNode(doc: FacetDoc, nodeId: string, target: StyleTarget, name: string): string | null {
  const n = doc.getNode(nodeId);
  if (!n) return null;
  const id = newId();
  let style: SharedStyle;
  if (target === 'fill') style = { id, kind: 'fill', name, fills: structuredClone(n.fills) };
  else if (target === 'stroke') style = { id, kind: 'fill', name, fills: structuredClone(n.strokes) };
  else if (target === 'text') {
    if (!n.textStyle) return null;
    style = { id, kind: 'text', name, textStyle: structuredClone(n.textStyle) };
  } else style = { id, kind: 'effect', name, effects: structuredClone(n.effects) };
  doc.transact(() => {
    doc.setStyle(style);
    doc.updateNode(nodeId, { [STYLE_LINK_KEY[target]]: id } as Partial<SceneNode>);
  });
  return id;
}

/** Links nodes to a style and copies its values onto them. */
export function applyStyle(doc: FacetDoc, nodeIds: readonly string[], target: StyleTarget, styleId: string): void {
  const style = getStyle(doc, styleId);
  if (!style) return;
  const values = valuesFor(style, target);
  if (!values) return;
  doc.transact(() => {
    for (const id of nodeIds) {
      const n = doc.getNode(id);
      if (!n || (target === 'text' && n.type !== 'text')) continue;
      doc.updateNode(id, { ...values, [STYLE_LINK_KEY[target]]: styleId } as Partial<SceneNode>);
    }
  });
}

/** Keeps the current values but removes the link. */
export function detachStyle(doc: FacetDoc, nodeIds: readonly string[], target: StyleTarget): void {
  doc.transact(() => {
    for (const id of nodeIds) doc.updateNode(id, { [STYLE_LINK_KEY[target]]: null } as Partial<SceneNode>);
  });
}

export function renameStyle(doc: FacetDoc, styleId: string, name: string): void {
  const s = getStyle(doc, styleId);
  if (s && name.trim()) doc.setStyle({ ...s, name: name.trim() });
}

/** Overwrites a style's values with a node's current values (linked nodes follow via the runtime). */
export function updateStyleFromNode(doc: FacetDoc, styleId: string, nodeId: string, target: StyleTarget): void {
  const s = getStyle(doc, styleId);
  const n = doc.getNode(nodeId);
  if (!s || !n) return;
  if (target === 'fill') doc.setStyle({ ...s, fills: structuredClone(n.fills) });
  else if (target === 'stroke') doc.setStyle({ ...s, fills: structuredClone(n.strokes) });
  else if (target === 'text' && n.textStyle) doc.setStyle({ ...s, textStyle: structuredClone(n.textStyle) });
  else if (target === 'effect') doc.setStyle({ ...s, effects: structuredClone(n.effects) });
}

/** Deletes a style; linked nodes keep their values and lose the link. */
export function deleteStyle(doc: FacetDoc, styleId: string): void {
  doc.transact(() => {
    for (const n of [...doc.allNodes()]) {
      for (const key of Object.values(STYLE_LINK_KEY)) {
        if (n[key] === styleId) doc.updateNode(n.id, { [key]: null } as Partial<SceneNode>);
      }
    }
    doc.deleteStyle(styleId);
  });
}

/**
 * Copies every style's values onto its linked nodes (only where they differ). Links to styles that
 * no longer exist are cleared. Call inside a transaction.
 */
export function propagateStyles(doc: FacetDoc): string[] {
  const touched: string[] = [];
  for (const n of [...doc.allNodes()]) {
    const patch: Partial<SceneNode> = {};
    for (const target of Object.keys(STYLE_LINK_KEY) as StyleTarget[]) {
      const key = STYLE_LINK_KEY[target];
      const sid = n[key];
      if (!sid) continue;
      const style = getStyle(doc, sid);
      if (!style) {
        (patch as Record<string, unknown>)[key] = null;
        continue;
      }
      const values = valuesFor(style, target);
      if (!values) continue;
      for (const [k, v] of Object.entries(values)) {
        if (JSON.stringify((n as unknown as Record<string, unknown>)[k]) !== JSON.stringify(v)) {
          (patch as Record<string, unknown>)[k] = v;
        }
      }
    }
    if (Object.keys(patch).length) {
      doc.updateNode(n.id, patch);
      touched.push(n.id);
    }
  }
  return touched;
}
