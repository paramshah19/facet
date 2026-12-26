// Viewport math: screen = page * zoom + (x, y). Pure functions, unit tested.
import type { Matrix, Point, Rect } from '@facet/shared';
import type { Viewport } from '../state/store';

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 256;

export function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

export function screenToPage(v: Viewport, p: Point): Point {
  return { x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom };
}

export function pageToScreen(v: Viewport, p: Point): Point {
  return { x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y };
}

export function viewMatrix(v: Viewport): Matrix {
  return [v.zoom, 0, 0, v.zoom, v.x, v.y];
}

/** Page-space rectangle visible in a viewport of the given CSS size. */
export function visibleRect(v: Viewport, width: number, height: number): Rect {
  return { x: -v.x / v.zoom, y: -v.y / v.zoom, width: width / v.zoom, height: height / v.zoom };
}

/** New viewport after zooming to `zoom` while keeping screen point `anchor` fixed. */
export function zoomAt(v: Viewport, zoom: number, anchor: Point): Viewport {
  const z = clampZoom(zoom);
  const page = screenToPage(v, anchor);
  return { zoom: z, x: anchor.x - page.x * z, y: anchor.y - page.y * z };
}

/** Viewport that fits `rect` into a screen area with padding; zoom capped at `maxZoom`. */
export function fitRect(rect: Rect, width: number, height: number, padding = 48, maxZoom = 1): Viewport {
  const availW = Math.max(1, width - padding * 2);
  const availH = Math.max(1, height - padding * 2);
  const zoom = clampZoom(Math.min(maxZoom, availW / Math.max(rect.width, 1e-6), availH / Math.max(rect.height, 1e-6)));
  return {
    zoom,
    x: width / 2 - (rect.x + rect.width / 2) * zoom,
    y: height / 2 - (rect.y + rect.height / 2) * zoom,
  };
}

const STEPS = [0.02, 0.05, 0.1, 0.125, 0.25, 0.333, 0.5, 0.667, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 32, 64, 128, 256];

/** Next preset zoom level in or out (Ctrl/Cmd +/-). */
export function stepZoom(z: number, dir: 1 | -1): number {
  if (dir > 0) return STEPS.find((s) => s > z * 1.001) ?? MAX_ZOOM;
  return [...STEPS].reverse().find((s) => s < z / 1.001) ?? MIN_ZOOM;
}

/** Wheel delta (pixels) → multiplicative zoom factor. Works for mouse wheels and pinch. */
export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const clamped = Math.max(-100, Math.min(100, px));
  return Math.exp(-clamped * 0.01);
}
