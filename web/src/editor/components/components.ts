// Components & instances (design-tools workstream).
// - A component is a frame-like node of type 'component'.
// - An instance (type 'instance', componentId) holds copies of the component's descendants; every
//   copy has masterNodeId → the node it mirrors ("source"). For a nested instance copied into an
//   instance, the source of its children is the master's nested instance children, so syncing the
//   outer tree recursively covers nested instances too.
// - `overrides` lists property keys the user changed on that node; sync never touches them.
import {
  localMatrix,
  transformRect,
  unionRects,
  type FacetDoc,
  type SceneNode,
  type SubtreePayload,
} from '@facet/shared';

/** Keys never synced from a source node. */
const NEVER_SYNC = new Set<string>([
  'id',
  'type',
  'parentId',
  'index',
  'componentId',
  'masterNodeId',
  'overrides',
  'description',
]);

/** Extra keys an instance root keeps for itself (its placement in the document). */
const ROOT_OWN = new Set<string>([
  'name',
  'x',
  'y',
  'rotation',
  'flipX',
  'flipY',
  'constraints',
  'layoutPositioning',
  'layoutAlignSelf',
  'layoutGrow',
  'locked',
  'visible',
  'interactions',
]);

export function isSyncKey(key: string, isRoot: boolean): boolean {
  return !NEVER_SYNC.has(key) && !(isRoot && ROOT_OWN.has(key));
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** True for an instance that is not itself a copy inside another instance. */
export function isTopLevelInstance(n: SceneNode | undefined): boolean {
  return !!n && n.type === 'instance' && !!n.componentId && !n.masterNodeId;
}

/** The node an instance node mirrors, or undefined. */
export function sourceOf(doc: FacetDoc, n: SceneNode): SceneNode | undefined {
  if (n.masterNodeId) return doc.getNode(n.masterNodeId);
  if (n.type === 'instance' && n.componentId) return doc.getNode(n.componentId);
  return undefined;
}

/** The nearest component (type 'component') containing `id`, including itself. */
export function owningComponent(doc: FacetDoc, id: string): SceneNode | undefined {
  let cur = doc.getNode(id);
  while (cur && cur.type !== 'page') {
    if (cur.type === 'component') return cur;
    cur = cur.parentId ? doc.getNode(cur.parentId) : undefined;
  }
  return undefined;
}

/** Nearest top-level instance containing `id`, including itself. */
export function owningInstance(doc: FacetDoc, id: string): SceneNode | undefined {
  let cur = doc.getNode(id);
  while (cur && cur.type !== 'page') {
    if (isTopLevelInstance(cur)) return cur;
    cur = cur.parentId ? doc.getNode(cur.parentId) : undefined;
  }
  return undefined;
}

export function listComponents(doc: FacetDoc): SceneNode[] {
  return [...doc.allNodes()].filter((n) => n.type === 'component');
}

export function instancesOf(doc: FacetDoc, componentId: string): SceneNode[] {
  return [...doc.allNodes()].filter((n) => n.componentId === componentId && isTopLevelInstance(n));
}

function boundsOf(n: SceneNode) {
  return transformRect(localMatrix(n), { x: 0, y: 0, width: n.width, height: n.height });
}

/**
 * Creates a component from the selection: a single frame becomes a component in place; anything
 * else is wrapped in a new component. Returns the component id.
 */
export function createComponent(doc: FacetDoc, ids: readonly string[]): string | null {
  const nodes = ids
    .map((id) => doc.getNode(id))
    .filter((n): n is SceneNode => !!n && n.type !== 'page' && n.type !== 'document' && n.type !== 'component');
  if (!nodes.length) return null;
  // never create components inside instances or other components' copies
  if (nodes.some((n) => owningInstance(doc, n.id))) return null;

  if (nodes.length === 1 && nodes[0].type === 'frame') {
    const f = nodes[0];
    doc.updateNode(f.id, { type: 'component', description: '' });
    return f.id;
  }

  const parentId = nodes[0].parentId!;
  const sibs = nodes.filter((n) => n.parentId === parentId);
  const bounds = unionRects(sibs.map(boundsOf))!;
  const order = doc.getChildIds(parentId);
  const frontmost = sibs.reduce((a, b) => (order.indexOf(a.id) > order.indexOf(b.id) ? a : b));
  const next = order[order.indexOf(frontmost.id) + 1] ?? null;
  return doc.transact(() => {
    const compId = doc.createNode(
      {
        type: 'component',
        parentId,
        name: sibs.length === 1 ? sibs[0].name : 'Component',
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        fills: [],
        clipContent: false,
        description: '',
      },
      next,
    );
    const sorted = [...sibs].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    for (const n of sorted) {
      doc.moveNode(n.id, compId, null);
      doc.updateNode(n.id, { x: n.x - bounds.x, y: n.y - bounds.y });
    }
    return compId;
  });
}

function cleanCopy(copy: SceneNode, original: SceneNode): SceneNode {
  const c: SceneNode = { ...copy, masterNodeId: original.id, overrides: [] };
  if (c.type === 'component') c.type = 'frame'; // components nested inside a master become frames in copies
  delete c.description;
  return c;
}

/** Copies a source subtree's children under `parentId`, linking copies via masterNodeId. */
function copyChildren(doc: FacetDoc, sourceIds: string[], parentId: string, beforeId: string | null = null) {
  if (!sourceIds.length) return;
  const payload: SubtreePayload = doc.serializeSubtrees(sourceIds);
  doc.insertSubtrees(payload, parentId, beforeId, (copy, original) => cleanCopy(copy, original));
}

/** Creates an instance of a component under `parentId` at (x, y). Returns the instance id. */
export function createInstance(doc: FacetDoc, componentId: string, parentId: string, x: number, y: number): string | null {
  const comp = doc.getNode(componentId);
  if (!comp || comp.type !== 'component') return null;
  if (componentId === parentId || doc.isAncestor(componentId, parentId)) return null; // no self-nesting
  return doc.transact(() => {
    const payload = doc.serializeSubtrees([componentId]);
    const { roots } = doc.insertSubtrees(payload, parentId, null, (copy, original, isRoot) => {
      if (!isRoot) return cleanCopy(copy, original);
      const root: SceneNode = { ...copy, type: 'instance', componentId, overrides: [], x, y };
      delete root.masterNodeId;
      delete root.description;
      return root;
    });
    return roots[0];
  });
}

/**
 * Brings one instance subtree in line with its source. Returns true when something was written.
 * Must run inside a transaction for one undo step.
 */
export function syncInstance(doc: FacetDoc, instanceId: string): boolean {
  let changed = false;
  const syncPair = (inst: SceneNode, src: SceneNode, isRoot: boolean, depth: number) => {
    if (depth > 64) return;
    const overrides = new Set(inst.overrides ?? []);
    const patch: Record<string, unknown> = {};
    const keys = new Set([...Object.keys(src), ...Object.keys(inst)]);
    for (const k of keys) {
      if (!isSyncKey(k, isRoot) || overrides.has(k)) continue;
      const sv = (src as unknown as Record<string, unknown>)[k];
      const iv = (inst as unknown as Record<string, unknown>)[k];
      if (!same(sv, iv)) patch[k] = sv;
    }
    if (Object.keys(patch).length) {
      doc.updateNode(inst.id, patch as Partial<SceneNode>);
      changed = true;
    }

    // children: match by masterNodeId
    const srcKids = doc.getChildren(src.id);
    const srcKidIds = new Set(srcKids.map((k) => k.id));
    const instKids = doc.getChildren(inst.id);
    const byMaster = new Map<string, SceneNode>();
    for (const k of instKids) {
      if (k.masterNodeId && srcKidIds.has(k.masterNodeId) && !byMaster.has(k.masterNodeId)) byMaster.set(k.masterNodeId, k);
      else if (k.masterNodeId) {
        // its source left this parent (deleted or moved): remove the stale copy
        doc.deleteNodes([k.id]);
        changed = true;
      }
    }
    for (const sk of srcKids) {
      const ik = byMaster.get(sk.id);
      if (!ik) {
        // new child in the master: copy it in at the same order position
        const payload = doc.serializeSubtrees([sk.id]);
        doc.insertSubtrees(payload, inst.id, null, (copy, original, isR) => {
          const c = cleanCopy(copy, original);
          return isR ? { ...c, index: sk.index } : c;
        });
        changed = true;
        continue;
      }
      if (ik.index !== sk.index) {
        doc.updateNode(ik.id, { index: sk.index });
        changed = true;
      }
      syncPair(doc.getNode(ik.id)!, sk, false, depth + 1);
    }
  };
  const inst = doc.getNode(instanceId);
  if (!inst) return false;
  const src = sourceOf(doc, inst);
  if (!src) return false;
  syncPair(inst, src, true, 0);
  return changed;
}

/**
 * Syncs every instance affected by changes to `changedIds` (nodes inside components). Handles
 * components containing instances of other components by repeating until stable.
 * Returns the ids of instances that were updated.
 */
export function syncAffected(doc: FacetDoc, changedIds: Iterable<string>, all = false): string[] {
  const queue: string[] = [];
  const seen = new Set<string>();
  const pushComp = (id: string | undefined) => {
    if (id && !seen.has(id)) {
      seen.add(id);
      queue.push(id);
    }
  };
  const ids = [...changedIds];
  // a deleted node can't be traced back to its component any more: check them all
  if (all || ids.some((id) => !doc.has(id))) for (const c of listComponents(doc)) pushComp(c.id);
  else for (const id of ids) pushComp(owningComponent(doc, id)?.id);
  const updated: string[] = [];
  while (queue.length) {
    const compId = queue.shift()!;
    for (const inst of instancesOf(doc, compId)) {
      if (syncInstance(doc, inst.id)) {
        updated.push(inst.id);
        // an instance living inside another component changes that component too
        pushComp(owningComponent(doc, inst.id)?.id);
      }
    }
  }
  return updated;
}

/**
 * Records overrides for instance nodes the user just edited: every sync key whose value now
 * differs from the source is added to the node's `overrides`.
 */
export function recordOverrides(doc: FacetDoc, changedIds: Iterable<string>): void {
  for (const id of changedIds) {
    const n = doc.getNode(id);
    if (!n) continue;
    const src = sourceOf(doc, n);
    if (!src) continue;
    const isRoot = isTopLevelInstance(n);
    const current = new Set(n.overrides ?? []);
    const add: string[] = [];
    const keys = new Set([...Object.keys(src), ...Object.keys(n)]);
    for (const k of keys) {
      if (!isSyncKey(k, isRoot) || current.has(k)) continue;
      if (!same((src as unknown as Record<string, unknown>)[k], (n as unknown as Record<string, unknown>)[k])) add.push(k);
    }
    if (add.length) doc.updateNode(id, { overrides: [...current, ...add].sort() });
  }
}

/** Turns an instance into a plain frame and unlinks all its copies. */
export function detachInstance(doc: FacetDoc, instanceId: string): boolean {
  const inst = doc.getNode(instanceId);
  if (!inst || inst.type !== 'instance') return false;
  doc.transact(() => {
    doc.updateNode(instanceId, { type: 'frame', componentId: undefined, overrides: undefined, masterNodeId: undefined });
    for (const d of doc.getDescendantIds(instanceId)) {
      const n = doc.getNode(d)!;
      // nested instances stay instances of their own component, but are no longer copies
      doc.updateNode(d, { masterNodeId: undefined, overrides: n.type === 'instance' ? [] : undefined });
    }
  });
  return true;
}

/** Clears all overrides in an instance and re-syncs it from its component. */
export function resetInstance(doc: FacetDoc, instanceId: string): boolean {
  const inst = doc.getNode(instanceId);
  if (!inst || inst.type !== 'instance') return false;
  doc.transact(() => {
    for (const id of [instanceId, ...doc.getDescendantIds(instanceId)]) {
      const n = doc.getNode(id)!;
      if (n.overrides?.length) doc.updateNode(id, { overrides: [] });
    }
    syncInstance(doc, owningInstance(doc, instanceId)?.id ?? instanceId);
  });
  return true;
}
