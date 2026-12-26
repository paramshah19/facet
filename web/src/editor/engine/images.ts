// Image cache for image fills. Public module (docs/ARCHITECTURE.md): `getImage`, `assetUrl`.
// `getImage` starts loading on first use and notifies listeners (the renderer) once it is ready.

const cache = new Map<string, HTMLImageElement>();
const ready = new Set<string>();
const failed = new Set<string>();
const listeners = new Set<(assetId: string) => void>();

/** URL the server serves an uploaded asset from. */
export function assetUrl(assetId: string): string {
  return `/api/assets/${encodeURIComponent(assetId)}`;
}

/** Returns the decoded image, or null while it is still loading (or failed). */
export function getImage(assetId: string): HTMLImageElement | null {
  if (!assetId || typeof Image === 'undefined') return null;
  if (ready.has(assetId)) return cache.get(assetId) ?? null;
  if (failed.has(assetId) || cache.has(assetId)) return null;
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    ready.add(assetId);
    listeners.forEach((l) => l(assetId));
  };
  img.onerror = () => {
    failed.add(assetId);
    listeners.forEach((l) => l(assetId));
  };
  cache.set(assetId, img);
  img.src = assetUrl(assetId);
  return null;
}

/** Resolves when the image is loaded (or failed → null). Useful for export/thumbnail code. */
export function loadImage(assetId: string): Promise<HTMLImageElement | null> {
  const now = getImage(assetId);
  if (now) return Promise.resolve(now);
  if (failed.has(assetId)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const off = onImageLoaded((id) => {
      if (id !== assetId) return;
      off();
      resolve(ready.has(assetId) ? cache.get(assetId)! : null);
    });
  });
}

/** True when the asset failed to load (renderer draws a placeholder). */
export function imageFailed(assetId: string): boolean {
  return failed.has(assetId);
}

/** Seeds the cache with an already decoded image (e.g. right after an upload). */
export function primeImage(assetId: string, img: HTMLImageElement): void {
  cache.set(assetId, img);
  ready.add(assetId);
  listeners.forEach((l) => l(assetId));
}

export function onImageLoaded(listener: (assetId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
