# Facet architecture

Facet is a free, self-hostable collaborative design tool. One Node process serves the API, realtime sync and the built web app. No paid services.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere | one language, shared types |
| Web | React 19 + Vite + Zustand + react-router 7 | fast dev, small state lib |
| Canvas | HTML Canvas 2D, custom renderer | full control, fast for thousands of nodes |
| Document | Yjs CRDT (`shared/src/doc.ts` → `FacetDoc`) | multiplayer + undo/redo for free, offline-safe merging |
| Server | Fastify 5 on Node 24 (run with `tsx`) | simple, fast |
| Database | Built-in `node:sqlite` (`DatabaseSync`) | zero install, a single file in `data/` |
| Assets | Files on disk in `data/assets/` | self-hosted, no S3 needed |
| Realtime | WebSocket at `/api/files/:id/sync`, y-protocols (sync + awareness) | standard Yjs wire format |
| Export | Canvas → PNG/JPG, own SVG serializer, jsPDF + svg2pdf.js → PDF | all client-side, free |
| Tests | Vitest (unit), Playwright (end-to-end) | |

## Layout

```
shared/   @facet/shared – document model, FacetDoc store, geometry, fractional index, API types
server/   @facet/server – Fastify API, auth, SQLite, assets, versions, realtime sync
web/      @facet/web    – React app (dashboard, editor, prototype viewer)
e2e/      Playwright tests
docs/     architecture, API, tasks
data/     runtime data (git-ignored): facet.db, assets/
```

## Document model (the contract everyone builds on)

- `shared/src/model.ts` defines `SceneNode`, paints, effects, auto-layout, interactions, comments, styles.
- A file is a `FacetDoc` (wraps `Y.Doc`). Nodes are stored flat in `ydoc.getMap('nodes')`, each a `Y.Map` of plain JSON values. Hierarchy = `parentId` + fractional `index` (siblings sorted ascending = back → front).
- Root node id `root` (type `document`) → pages → layers.
- `x/y` are relative to the parent. Rotation in degrees around the node center. Use `doc.getWorldMatrix(id)` for page coordinates.
- **All edits go through `FacetDoc` methods** (`createNode`, `updateNode`, `deleteNodes`, `moveNode`, `reorder`, `insertSubtrees`, `setStyle`, `setComment`). Wrap multi-step user actions in `doc.transact(() => …)` so they are one undo step. Call `doc.stopCapturing()` at the start of each discrete user gesture.
- Never mutate snapshot objects returned by `getNode`. They are replaced on change (reference equality = unchanged).
- Comments and their replies live in `ydoc.getMap('comments')` (realtime, not undoable).
- Binary file content = `Y.encodeStateAsUpdate`. Server stores it merged (`Y.mergeUpdates`), so saving is idempotent and never loses concurrent edits.

Changing `model.ts` or `doc.ts`: additive only (new optional fields / new methods). Never rename or remove.

## Editor state

`web/src/editor/state/store.ts` (Zustand `useEditor`): selection, tool, viewport, current page, editing modes, panel tabs. The document itself is NOT in the store, only a reference and `docVersion`.

Viewport mapping: `screen = page * zoom + (viewport.x, viewport.y)`.

Command registry: `editor/commands.ts` (`registerCommand`, `runCommand`, `listCommands`). Menus, context menu and the keyboard handler (engine) read it; other areas register their commands there (e.g. design tools registers `component.create` Mod+Alt+K, `layout.add` Shift+A; collab registers `comment.tool` C). Command ids are `area.verb`.

Engine public modules other areas may import (engine keeps these signatures stable):
- `editor/engine/text.ts`: `layoutText(node: SceneNode): { lines: { text: string; x: number; y: number /* baseline, local coords */; width: number }[]; width: number; height: number }` and `fontString(style: TextStyleProps): string` (CSS font shorthand). Used by the renderer AND the SVG exporter so text wraps identically.
- `editor/engine/images.ts`: `getImage(assetId): HTMLImageElement | null` (starts loading, triggers re-render when ready), `assetUrl(assetId): string`.
- `editor/engine/render.ts`: `renderScene(ctx, doc, rootIds, opts: { matrix?: Matrix; pixelRatio?: number; background?: string | null })` draws nodes with full styling (used for thumbnails, prototype viewer).
- `editor/engine/hitTest.ts`: `hitTest(doc, pageId, point, opts)` → node id or null.

## Coding standards

- TypeScript strict. No `any` unless commented why.
- Match surrounding style: 2-space indent, single quotes, semicolons, ~120 col.
- UI colors/sizes from CSS variables in `tokens.css`. Plain CSS files colocated (`Foo.css` next to `Foo.tsx`), class names prefixed by area (`dash-`, `ed-`, `pp-`, `collab-`, `proto-`).
- Every interactive control: keyboard reachable, has an accessible name (`aria-label` for icon buttons), visible focus.
- Icons: inline SVG components. Common ones in `web/src/app/icons.tsx`; put area-specific icons in your own area's `icons.tsx`. No icon fonts, no external CDNs.
