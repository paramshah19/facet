import * as Y from 'yjs';
import { nanoid } from 'nanoid';
import { createNodeData } from './defaults';
import { keyBetween } from './fractional';
import { IDENTITY, localMatrix, multiply, type Matrix } from './geometry';
import {
  CONTAINER_TYPES,
  ROOT_ID,
  SCHEMA_VERSION,
  type Comment,
  type DocumentJSON,
  type NodeType,
  type SceneNode,
  type SharedStyle,
} from './model';

/** Transaction origin for edits made by this client. Only these are recorded by undo. */
export const LOCAL_ORIGIN = 'facet-local';

export interface DocChange {
  /** Node ids whose data changed, were added or were removed. */
  changedIds: Set<string>;
  /** True when the hierarchy/order changed (some node added, removed, reparented or reordered). */
  structureChanged: boolean;
  stylesChanged: boolean;
  commentsChanged: boolean;
  /** True when the change originated from this client. */
  local: boolean;
}

/** Serializable bundle of subtrees, used by copy/paste, duplicate and component instancing. */
export interface SubtreePayload {
  /** Root node ids of the bundle, back-to-front. */
  roots: string[];
  nodes: Record<string, SceneNode>;
}

export type NewNode = Partial<SceneNode> & { type: NodeType; parentId: string };

export function newId(): string {
  return nanoid(12);
}

/**
 * The editable design file. Wraps a Y.Doc and keeps a plain-object snapshot cache so renderers
 * can read nodes cheaply. Snapshot objects are replaced (never mutated) when a node changes, so
 * reference equality tells you whether a node changed.
 */
export class FacetDoc {
  readonly ydoc: Y.Doc;
  readonly nodes: Y.Map<Y.Map<unknown>>;
  readonly styles: Y.Map<SharedStyle>;
  readonly comments: Y.Map<Comment>;
  readonly meta: Y.Map<unknown>;
  readonly undoManager: Y.UndoManager;
  /** Increments on every change; handy as a React dependency. */
  version = 0;

  private cache = new Map<string, SceneNode>();
  private childIndex: Map<string, string[]> | null = null;
  private listeners = new Set<(change: DocChange) => void>();

  constructor(ydoc: Y.Doc = new Y.Doc()) {
    this.ydoc = ydoc;
    this.nodes = ydoc.getMap('nodes');
    this.styles = ydoc.getMap('styles');
    this.comments = ydoc.getMap('comments');
    this.meta = ydoc.getMap('meta');
    this.undoManager = new Y.UndoManager([this.nodes, this.styles], {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      captureTimeout: 400,
    });
    this.nodes.forEach((m, id) => this.cache.set(id, m.toJSON() as SceneNode));
    this.ydoc.on('afterTransaction', (tr: Y.Transaction) => this.handleTransaction(tr));
  }

  /** A new file with a document root and one empty page. */
  static create(): FacetDoc {
    const doc = new FacetDoc();
    doc.ydoc.transact(() => {
      doc.meta.set('schemaVersion', SCHEMA_VERSION);
      doc.insertRaw(createNodeData({ id: ROOT_ID, type: 'document', parentId: null, index: 'V' }));
      doc.createNode({ type: 'page', parentId: ROOT_ID, name: 'Page 1' });
    }, 'facet-init');
    return doc;
  }

  static fromState(update: Uint8Array): FacetDoc {
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, update, 'facet-load');
    return new FacetDoc(ydoc);
  }

  static fromJSON(json: DocumentJSON): FacetDoc {
    const doc = new FacetDoc();
    doc.ydoc.transact(() => {
      doc.meta.set('schemaVersion', json.meta.schemaVersion ?? SCHEMA_VERSION);
      for (const node of Object.values(json.nodes)) doc.insertRaw(node);
      for (const s of Object.values(json.styles ?? {})) doc.styles.set(s.id, s);
      for (const c of Object.values(json.comments ?? {})) doc.comments.set(c.id, c);
    }, 'facet-load');
    return doc;
  }

  encodeState(): Uint8Array {
    return Y.encodeStateAsUpdate(this.ydoc);
  }

  applyUpdate(update: Uint8Array, origin: unknown = 'remote'): void {
    Y.applyUpdate(this.ydoc, update, origin);
  }

  toJSON(): DocumentJSON {
    return {
      meta: { schemaVersion: (this.meta.get('schemaVersion') as number) ?? SCHEMA_VERSION },
      nodes: Object.fromEntries(this.cache),
      styles: this.styles.toJSON() as Record<string, SharedStyle>,
      comments: this.comments.toJSON() as Record<string, Comment>,
    };
  }

  // ---------- reading ----------

  getNode(id: string): SceneNode | undefined {
    return this.cache.get(id);
  }

  has(id: string): boolean {
    return this.cache.has(id);
  }

  allNodes(): IterableIterator<SceneNode> {
    return this.cache.values();
  }

  getChildIds(parentId: string): readonly string[] {
    if (!this.childIndex) this.rebuildChildIndex();
    return this.childIndex!.get(parentId) ?? [];
  }

  /** Children sorted back → front. */
  getChildren(parentId: string): SceneNode[] {
    return this.getChildIds(parentId).map((id) => this.cache.get(id)!);
  }

  getPages(): SceneNode[] {
    return this.getChildren(ROOT_ID);
  }

  getParent(id: string): SceneNode | undefined {
    const p = this.cache.get(id)?.parentId;
    return p ? this.cache.get(p) : undefined;
  }

  /** Ancestors from the direct parent up to (and including) the document root. */
  getAncestors(id: string): SceneNode[] {
    const out: SceneNode[] = [];
    let cur = this.getParent(id);
    while (cur) {
      out.push(cur);
      cur = this.getParent(cur.id);
    }
    return out;
  }

  /** The page a node lives on (the node itself if it is a page). */
  getPageOf(id: string): SceneNode | undefined {
    let cur = this.cache.get(id);
    while (cur && cur.type !== 'page') cur = this.getParent(cur.id);
    return cur;
  }

  /** All descendant ids, depth-first, back → front. Does not include `id`. */
  getDescendantIds(id: string): string[] {
    const out: string[] = [];
    const walk = (pid: string) => {
      for (const c of this.getChildIds(pid)) {
        out.push(c);
        walk(c);
      }
    };
    walk(id);
    return out;
  }

  isAncestor(ancestorId: string, id: string): boolean {
    return this.getAncestors(id).some((a) => a.id === ancestorId);
  }

  /** Matrix from a node's local box into page coordinates. Pages and the root are identity. */
  getWorldMatrix(id: string): Matrix {
    const node = this.cache.get(id);
    if (!node || node.type === 'page' || node.type === 'document') return [...IDENTITY];
    return multiply(this.getWorldMatrix(node.parentId!), localMatrix(node));
  }

  // ---------- writing ----------

  /** Runs `fn` as one undoable step and one change notification. */
  transact<T>(fn: () => T): T {
    let result!: T;
    this.ydoc.transact(() => {
      result = fn();
    }, LOCAL_ORIGIN);
    return result;
  }

  /**
   * Creates a node. By default it goes in front of its siblings; pass `beforeId` to place it
   * directly behind that sibling. Returns the new id.
   */
  createNode(init: NewNode, beforeId: string | null = null): string {
    const id = init.id ?? newId();
    const index = this.indexFor(init.parentId, beforeId);
    this.transact(() => this.insertRaw(createNodeData({ ...init, id, index })));
    return id;
  }

  /** Writes only keys whose value actually changed. */
  updateNode(id: string, patch: Partial<SceneNode>): void {
    const ymap = this.nodes.get(id);
    if (!ymap) return;
    this.transact(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'id') continue;
        if (v === undefined) {
          if (ymap.has(k)) ymap.delete(k);
          continue;
        }
        const cur = ymap.get(k);
        if (cur === v || (typeof v === 'object' && JSON.stringify(cur) === JSON.stringify(v))) continue;
        ymap.set(k, structuredClone(v));
      }
      this.cache.set(id, ymap.toJSON() as SceneNode);
      if ('parentId' in patch || 'index' in patch) this.childIndex = null;
    });
  }

  /** Deletes nodes and all their descendants. */
  deleteNodes(ids: readonly string[]): void {
    this.transact(() => {
      for (const id of ids) {
        if (id === ROOT_ID || !this.nodes.has(id)) continue;
        for (const d of this.getDescendantIds(id)) {
          this.nodes.delete(d);
          this.cache.delete(d);
        }
        this.nodes.delete(id);
        this.cache.delete(id);
        this.childIndex = null;
      }
    });
  }

  /**
   * Reparents/reorders `id` under `parentId`, directly behind `beforeId` (null = frontmost).
   * Does not change x/y; callers convert coordinates when reparenting across frames.
   */
  moveNode(id: string, parentId: string, beforeId: string | null = null): void {
    if (id === parentId || this.isAncestor(id, parentId)) return;
    const ymap = this.nodes.get(id);
    if (!ymap) return;
    this.transact(() => {
      const index = this.indexFor(parentId, beforeId, id);
      ymap.set('parentId', parentId);
      ymap.set('index', index);
      this.cache.set(id, { ...this.cache.get(id)!, parentId, index });
      this.childIndex = null;
    });
  }

  /** Changes stacking order among siblings. */
  reorder(id: string, where: 'forward' | 'backward' | 'front' | 'back'): void {
    const node = this.cache.get(id);
    if (!node?.parentId) return;
    const sibs = this.getChildIds(node.parentId);
    const i = sibs.indexOf(id);
    let beforeId: string | null;
    if (where === 'front') beforeId = null;
    else if (where === 'back') beforeId = sibs[0] === id ? sibs[1] ?? null : sibs[0];
    else if (where === 'forward') {
      if (i >= sibs.length - 1) return;
      beforeId = sibs[i + 2] ?? null;
    } else {
      if (i <= 0) return;
      beforeId = sibs[i - 1];
    }
    if (where === 'back' && sibs[0] === id) return;
    this.moveNode(id, node.parentId, beforeId);
  }

  /** Copies subtrees (with all descendants) into a plain payload. Ancestors of other ids win. */
  serializeSubtrees(ids: readonly string[]): SubtreePayload {
    const set = new Set(ids);
    const roots = ids.filter((id) => this.has(id) && !this.getAncestors(id).some((a) => set.has(a.id)));
    const nodes: Record<string, SceneNode> = {};
    for (const r of roots) {
      nodes[r] = structuredClone(this.cache.get(r)!);
      for (const d of this.getDescendantIds(r)) nodes[d] = structuredClone(this.cache.get(d)!);
    }
    return { roots, nodes };
  }

  /**
   * Inserts a payload under `parentId` with fresh ids. `mapNode` can tweak each copy (e.g. offset
   * the roots, set masterNodeId). Returns the new root ids in order, plus the old→new id map.
   */
  insertSubtrees(
    payload: SubtreePayload,
    parentId: string,
    beforeId: string | null = null,
    mapNode?: (copy: SceneNode, original: SceneNode, isRoot: boolean) => SceneNode,
  ): { roots: string[]; idMap: Map<string, string> } {
    const idMap = new Map<string, string>();
    for (const oldId of Object.keys(payload.nodes)) idMap.set(oldId, newId());
    const newRoots: string[] = [];
    this.transact(() => {
      for (const oldRoot of payload.roots) {
        const index = this.indexFor(parentId, beforeId);
        const insert = (oldId: string, newParent: string, idx: string, isRoot: boolean) => {
          const original = payload.nodes[oldId];
          let copy: SceneNode = { ...structuredClone(original), id: idMap.get(oldId)!, parentId: newParent, index: idx };
          if (mapNode) copy = mapNode(copy, original, isRoot);
          this.insertRaw(copy);
          const kids = Object.values(payload.nodes)
            .filter((n) => n.parentId === oldId)
            .sort((a, b) => (a.index < b.index ? -1 : a.index > b.index ? 1 : 0));
          for (const k of kids) insert(k.id, copy.id, k.index, false);
        };
        insert(oldRoot, parentId, index, true);
        newRoots.push(idMap.get(oldRoot)!);
      }
    });
    return { roots: newRoots, idMap };
  }

  setStyle(style: SharedStyle): void {
    this.transact(() => this.styles.set(style.id, structuredClone(style)));
  }

  deleteStyle(id: string): void {
    this.transact(() => this.styles.delete(id));
  }

  /** Comments are not part of undo history, so they bypass `transact`'s tracked origin. */
  setComment(comment: Comment): void {
    this.ydoc.transact(() => this.comments.set(comment.id, structuredClone(comment)), 'facet-comment');
  }

  deleteComment(id: string): void {
    this.ydoc.transact(() => {
      this.comments.delete(id);
      this.comments.forEach((c, cid) => {
        if (c.parentId === id) this.comments.delete(cid);
      });
    }, 'facet-comment');
  }

  undo(): void {
    this.undoManager.undo();
  }

  redo(): void {
    this.undoManager.redo();
  }

  /** Ends the current undo step so the next edit starts a new one. */
  stopCapturing(): void {
    this.undoManager.stopCapturing();
  }

  subscribe(listener: (change: DocChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    this.listeners.clear();
    this.undoManager.destroy();
    this.ydoc.destroy();
  }

  // ---------- internals ----------

  /** Fractional index placing a child of `parentId` directly behind `beforeId` (null = front). */
  indexFor(parentId: string, beforeId: string | null, excludeId?: string): string {
    const sibs = this.getChildIds(parentId).filter((s) => s !== excludeId);
    const keyOf = (id: string) => this.cache.get(id)!.index;
    if (beforeId === null || !sibs.includes(beforeId)) {
      const last = sibs[sibs.length - 1];
      return keyBetween(last ? keyOf(last) : null, null);
    }
    const i = sibs.indexOf(beforeId);
    const prev = sibs[i - 1];
    return keyBetween(prev ? keyOf(prev) : null, keyOf(beforeId));
  }

  private insertRaw(node: SceneNode): void {
    const ymap = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(node)) if (v !== undefined) ymap.set(k, structuredClone(v));
    this.nodes.set(node.id, ymap);
    // keep reads inside the same transaction consistent
    this.cache.set(node.id, structuredClone(node));
    this.childIndex = null;
  }

  private rebuildChildIndex(): void {
    const idx = new Map<string, string[]>();
    for (const n of this.cache.values()) {
      if (!n.parentId || !this.cache.has(n.parentId)) continue;
      let arr = idx.get(n.parentId);
      if (!arr) idx.set(n.parentId, (arr = []));
      arr.push(n.id);
    }
    for (const arr of idx.values()) {
      arr.sort((a, b) => {
        const ka = this.cache.get(a)!.index;
        const kb = this.cache.get(b)!.index;
        // id tiebreak keeps order deterministic when two clients pick the same key concurrently
        return ka < kb ? -1 : ka > kb ? 1 : a < b ? -1 : 1;
      });
    }
    this.childIndex = idx;
  }

  private handleTransaction(tr: Y.Transaction): void {
    const changedIds = new Set<string>();
    let structureChanged = false;
    let stylesChanged = false;
    let commentsChanged = false;

    for (const [changedType, keys] of tr.changed) {
      const type = changedType as unknown;
      if (type === this.nodes) {
        for (const id of keys) {
          if (id === null) continue;
          changedIds.add(id);
          structureChanged = true;
          const m = this.nodes.get(id);
          if (m) this.cache.set(id, m.toJSON() as SceneNode);
          else this.cache.delete(id);
        }
      } else if (type === this.styles) {
        stylesChanged = true;
      } else if (type === this.comments) {
        commentsChanged = true;
      } else if (type instanceof Y.Map && type.parent === this.nodes) {
        const id = type.get('id') as string;
        if (!id) continue;
        changedIds.add(id);
        if (keys.has('parentId') || keys.has('index')) structureChanged = true;
        if (this.nodes.get(id) === type) this.cache.set(id, (type as Y.Map<unknown>).toJSON() as SceneNode);
      }
    }

    if (!changedIds.size && !stylesChanged && !commentsChanged) return;
    if (structureChanged) this.childIndex = null;
    this.version++;
    const change: DocChange = {
      changedIds,
      structureChanged,
      stylesChanged,
      commentsChanged,
      local: tr.local && tr.origin !== 'remote',
    };
    for (const l of this.listeners) l(change);
  }
}

export function isContainer(type: NodeType): boolean {
  return CONTAINER_TYPES.has(type);
}
