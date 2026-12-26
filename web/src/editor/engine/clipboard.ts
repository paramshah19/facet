// Clipboard payloads: copy subtrees with their page transforms, paste into any parent keeping the
// on-page placement (or re-centred). Pure helpers + system clipboard glue. Unit tested.
import {
  invert,
  multiply,
  transformRect,
  translate,
  unionRects,
  type FacetDoc,
  type Matrix,
  type Point,
  type Rect,
  type SceneNode,
  type SubtreePayload,
} from '@facet/shared';
import { transformFromWorld } from './transform';
import { sortByDocumentOrder, topLevelIds } from './selection';

export const FACET_MIME = 'application/x-facet';

export interface ClipboardData {
  facet: 1;
  payload: SubtreePayload;
  /** Page-space world matrix of each root at copy time. */
  world: Record<string, Matrix>;
  /** Page-space bounds of all roots. */
  bounds: Rect;
  /** Source file and page, so paste can tell "same place" apart. */
  sourcePageId: string | null;
}

export function buildClipboardData(doc: FacetDoc, ids: readonly string[]): ClipboardData | null {
  const roots = sortByDocumentOrder(doc, topLevelIds(doc, ids));
  if (!roots.length) return null;
  const payload = doc.serializeSubtrees(roots);
  const world: Record<string, Matrix> = {};
  const rects: Rect[] = [];
  for (const id of payload.roots) {
    const n = doc.getNode(id)!;
    world[id] = doc.getWorldMatrix(id);
    rects.push(transformRect(world[id], { x: 0, y: 0, width: n.width, height: n.height }));
  }
  return { facet: 1, payload, world, bounds: unionRects(rects)!, sourcePageId: doc.getPageOf(roots[0])?.id ?? null };
}

export function encodeClipboard(data: ClipboardData): string {
  return JSON.stringify(data);
}

export function decodeClipboard(text: string | null | undefined): ClipboardData | null {
  if (!text) return null;
  try {
    const d = JSON.parse(text) as ClipboardData;
    if (d && d.facet === 1 && d.payload && Array.isArray(d.payload.roots) && d.payload.nodes) return d;
  } catch {
    /* not ours */
  }
  return null;
}

/** HTML flavour carrying the payload, for apps/browsers that drop custom MIME types. */
export function encodeClipboardHtml(data: ClipboardData): string {
  const b64 = btoa(unescape(encodeURIComponent(encodeClipboard(data))));
  return `<meta charset="utf-8"><span data-facet="${b64}"></span>`;
}

export function decodeClipboardHtml(html: string | null | undefined): ClipboardData | null {
  const m = html?.match(/data-facet="([^"]+)"/);
  if (!m) return null;
  try {
    return decodeClipboard(decodeURIComponent(escape(atob(m[1]))));
  } catch {
    return null;
  }
}

/** Plain-text fallback: text content of text nodes, else layer names. */
export function clipboardText(data: ClipboardData): string {
  const nodes = Object.values(data.payload.nodes);
  const texts = nodes.filter((n) => n.type === 'text' && n.characters).map((n) => n.characters!);
  if (texts.length) return texts.join('\n');
  return data.payload.roots.map((id) => data.payload.nodes[id]?.name ?? '').join('\n');
}

/**
 * Inserts clipboard data under `parentId`. `offset` shifts the whole paste in page space (e.g. to
 * re-centre it in the viewport). Root nodes keep their page transform otherwise.
 */
export function pasteClipboardData(
  doc: FacetDoc,
  data: ClipboardData,
  parentId: string,
  offset: Point = { x: 0, y: 0 },
  beforeId: string | null = null,
): string[] {
  const parentWorld = doc.getWorldMatrix(parentId);
  const shift = translate(offset.x, offset.y);
  const { roots } = doc.insertSubtrees(data.payload, parentId, beforeId, (copy: SceneNode, original: SceneNode, isRoot) => {
    if (!isRoot) return copy;
    const w = data.world[original.id] ?? [1, 0, 0, 1, original.x, original.y];
    const t = transformFromWorld(multiply(shift, w), parentWorld, copy.width, copy.height, copy.flipY && !copy.flipX);
    return { ...copy, ...t };
  });
  return roots;
}

/** Offset that moves `bounds` so its centre lands on `center`. */
export function centerOffset(bounds: Rect, center: Point): Point {
  return { x: Math.round(center.x - (bounds.x + bounds.width / 2)), y: Math.round(center.y - (bounds.y + bounds.height / 2)) };
}

/** Page-space point → a parent's local coordinates. */
export function toLocal(doc: FacetDoc, parentId: string, p: Point): Point {
  const m = invert(doc.getWorldMatrix(parentId));
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

// ---- system clipboard glue (browser only) ----

let memory: ClipboardData | null = null;

/** Last copied data in this tab (fallback when the system clipboard is unavailable). */
export function memoryClipboard(): ClipboardData | null {
  return memory;
}

/** Writes into a copy/cut ClipboardEvent's DataTransfer. */
export function writeToDataTransfer(dt: DataTransfer, data: ClipboardData): void {
  memory = data;
  dt.setData(FACET_MIME, encodeClipboard(data));
  dt.setData('text/html', encodeClipboardHtml(data));
  dt.setData('text/plain', clipboardText(data));
}

export function readFromDataTransfer(dt: DataTransfer): ClipboardData | null {
  return decodeClipboard(dt.getData(FACET_MIME)) ?? decodeClipboardHtml(dt.getData('text/html'));
}

/** Copy without a native event (menu click): async clipboard API, then in-memory fallback. */
export async function writeSystemClipboard(data: ClipboardData): Promise<void> {
  memory = data;
  try {
    const html = new Blob([encodeClipboardHtml(data)], { type: 'text/html' });
    const text = new Blob([clipboardText(data)], { type: 'text/plain' });
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': html, 'text/plain': text })]);
  } catch {
    /* permission denied or unsupported: memory fallback only */
  }
}

/** Reads facet data or images without a native paste event (menu click). */
export async function readSystemClipboard(): Promise<{ data: ClipboardData | null; images: Blob[] }> {
  const images: Blob[] = [];
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      if (item.types.includes('text/html')) {
        const d = decodeClipboardHtml(await (await item.getType('text/html')).text());
        if (d) return { data: d, images };
      }
      for (const t of item.types) if (t.startsWith('image/')) images.push(await item.getType(t));
    }
  } catch {
    /* fall back to memory */
  }
  return { data: images.length ? null : memory, images };
}
