// Pure helpers for the dashboard. Kept free of React so they are easy to unit test.
import type { FileMeta } from '@facet/shared';

// ---------- relative time ----------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "just now", "3 min ago", "2 hours ago", "yesterday", "4 days ago", "Mar 4", "Mar 4, 2024". */
export function relativeTime(ts: number, now: number = Date.now()): string {
  const diff = now - ts;
  if (diff < 45_000) return 'just now';
  if (diff < HOUR) {
    const m = Math.max(1, Math.round(diff / MINUTE));
    return m >= 60 ? '1 hour ago' : `${m} min ago`;
  }
  if (diff < DAY) {
    const h = Math.round(diff / HOUR);
    if (h >= 24) return 'yesterday';
    return h === 1 ? '1 hour ago' : `${h} hours ago`;
  }
  const days = Math.floor(diff / DAY);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  const d = new Date(ts);
  const n = new Date(now);
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === n.getFullYear() ? base : `${base}, ${d.getFullYear()}`;
}

// ---------- sorting / filtering ----------

export type SortKey = 'updated' | 'name' | 'created' | 'opened';

export const SORT_LABELS: Record<SortKey, string> = {
  opened: 'Last opened',
  updated: 'Last edited',
  name: 'Name',
  created: 'Date created',
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Returns a new array. Time sorts are newest first; name sort is A→Z with natural number ordering. */
export function sortFiles(files: readonly FileMeta[], key: SortKey): FileMeta[] {
  const out = files.slice();
  switch (key) {
    case 'name':
      out.sort((a, b) => collator.compare(a.name, b.name) || b.updatedAt - a.updatedAt);
      break;
    case 'created':
      out.sort((a, b) => b.createdAt - a.createdAt);
      break;
    case 'opened':
      out.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || b.updatedAt - a.updatedAt);
      break;
    default:
      out.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return out;
}

/** Case-insensitive substring match, used to filter an already-loaded list. */
export function filterFiles(files: readonly FileMeta[], query: string): FileMeta[] {
  const q = query.trim().toLowerCase();
  if (!q) return files.slice();
  return files.filter((f) => f.name.toLowerCase().includes(q));
}

// ---------- validation ----------

export function validateEmail(email: string): string | null {
  const v = email.trim();
  if (!v) return 'Enter your email address.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'Enter a valid email address, like name@example.com.';
  return null;
}

export function validatePassword(pw: string): string | null {
  if (!pw) return 'Enter a password.';
  if (pw.length < 8) return 'Use at least 8 characters.';
  return null;
}

/** Only allow same-origin relative paths as a post-login redirect (blocks //evil.com and javascript:). */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  if (next.startsWith('/login') || next.startsWith('/signup')) return '/';
  return next;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// ---------- localStorage (never throws) ----------

export function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = window.localStorage.getItem(key);
    return v !== null && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage blocked: preference just isn't remembered */
  }
}

// ---------- faceted placeholder art ----------

/** Small deterministic PRNG (mulberry32) so a file always gets the same artwork. */
export function seededRandom(seedText: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Facet {
  points: string;
  /** 0..1, how strongly the accent color shows. */
  weight: number;
}

/**
 * A low-poly triangulated field: a jittered grid split into triangles whose shade follows a
 * diagonal "light" plus noise. Same seed → same facets. Coordinates fit `0 0 width height`.
 */
export function facetPattern(seed: string, cols = 6, rows = 4, width = 240, height = 150): Facet[] {
  const rand = seededRandom(seed);
  const cw = width / cols;
  const rh = height / rows;
  const pts: [number, number][][] = [];
  for (let r = 0; r <= rows; r++) {
    const row: [number, number][] = [];
    for (let c = 0; c <= cols; c++) {
      const edgeX = c === 0 || c === cols;
      const edgeY = r === 0 || r === rows;
      const jx = edgeX ? 0 : (rand() - 0.5) * cw * 0.8;
      const jy = edgeY ? 0 : (rand() - 0.5) * rh * 0.8;
      row.push([round(c * cw + jx), round(r * rh + jy)]);
    }
    pts.push(row);
  }
  const angle = rand() * Math.PI * 2;
  const lx = Math.cos(angle);
  const ly = Math.sin(angle);
  const out: Facet[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = pts[r][c];
      const b = pts[r][c + 1];
      const d = pts[r + 1][c];
      const e = pts[r + 1][c + 1];
      const flip = rand() > 0.5;
      const tris = flip ? [[a, b, e], [a, e, d]] : [[a, b, d], [b, e, d]];
      for (const t of tris) {
        const cx = (t[0][0] + t[1][0] + t[2][0]) / 3 / width - 0.5;
        const cy = (t[0][1] + t[1][1] + t[2][1]) / 3 / height - 0.5;
        const light = (cx * lx + cy * ly) * 1.1 + 0.5; // ~0..1 across the card
        const weight = clamp01(light * 0.75 + rand() * 0.25);
        out.push({ points: t.map((p) => `${p[0]},${p[1]}`).join(' '), weight: round(weight, 3) });
      }
    }
  }
  return out;
}

function round(n: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

/** Route that opens a file: boards live at /board/:id, design files at /file/:id. */
export function fileLink(fileId: string, kind: 'design' | 'board' = 'design'): string {
  return `/${kind === 'board' ? 'board' : 'file'}/${encodeURIComponent(fileId)}`;
}
