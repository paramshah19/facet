import { describe, expect, it } from 'vitest';
import type { FileMeta } from '@facet/shared';
import {
  facetPattern,
  filterFiles,
  initials,
  readPref,
  relativeTime,
  safeNext,
  seededRandom,
  sortFiles,
  validateEmail,
  validatePassword,
  writePref,
} from './utils';
import { fileQueryString } from './data';

const NOW = new Date(2026, 9, 26, 12, 0, 0).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('relativeTime', () => {
  it('handles seconds and minutes', () => {
    expect(relativeTime(NOW - 5_000, NOW)).toBe('just now');
    expect(relativeTime(NOW + 10_000, NOW)).toBe('just now'); // clock skew
    expect(relativeTime(NOW - 50_000, NOW)).toBe('1 min ago');
    expect(relativeTime(NOW - 3 * MIN, NOW)).toBe('3 min ago');
    expect(relativeTime(NOW - 59 * MIN, NOW)).toBe('59 min ago');
  });
  it('handles hours, yesterday and days', () => {
    expect(relativeTime(NOW - 59.8 * MIN, NOW)).toBe('1 hour ago');
    expect(relativeTime(NOW - HOUR, NOW)).toBe('1 hour ago');
    expect(relativeTime(NOW - 5 * HOUR, NOW)).toBe('5 hours ago');
    expect(relativeTime(NOW - 23.8 * HOUR, NOW)).toBe('yesterday');
    expect(relativeTime(NOW - 30 * HOUR, NOW)).toBe('yesterday');
    expect(relativeTime(NOW - 3 * DAY, NOW)).toBe('3 days ago');
  });
  it('falls back to dates', () => {
    expect(relativeTime(new Date(2026, 2, 4).getTime(), NOW)).toBe('Mar 4');
    expect(relativeTime(new Date(2024, 2, 4).getTime(), NOW)).toBe('Mar 4, 2024');
  });
});

function file(p: Partial<FileMeta> & { id: string }): FileMeta {
  return {
    kind: 'board',
    projectId: 'p',
    teamId: 't',
    name: p.id,
    ownerId: 'u',
    role: 'owner',
    linkAccess: 'none',
    starred: false,
    thumbnailUrl: null,
    createdAt: 0,
    updatedAt: 0,
    lastOpenedAt: null,
    deletedAt: null,
    ...p,
  };
}

describe('sortFiles', () => {
  const files = [
    file({ id: 'a', name: 'Banner 10', createdAt: 3, updatedAt: 1, lastOpenedAt: null }),
    file({ id: 'b', name: 'banner 2', createdAt: 1, updatedAt: 3, lastOpenedAt: 5 }),
    file({ id: 'c', name: 'Alpha', createdAt: 2, updatedAt: 2, lastOpenedAt: 9 }),
  ];
  it('sorts by updated (newest first) by default', () => {
    expect(sortFiles(files, 'updated').map((f) => f.id)).toEqual(['b', 'c', 'a']);
  });
  it('sorts by name naturally and case-insensitively', () => {
    expect(sortFiles(files, 'name').map((f) => f.name)).toEqual(['Alpha', 'banner 2', 'Banner 10']);
  });
  it('sorts by created and by opened (never-opened last)', () => {
    expect(sortFiles(files, 'created').map((f) => f.id)).toEqual(['a', 'c', 'b']);
    expect(sortFiles(files, 'opened').map((f) => f.id)).toEqual(['c', 'b', 'a']);
  });
  it('does not mutate its input', () => {
    const copy = files.slice();
    sortFiles(files, 'name');
    expect(files).toEqual(copy);
  });
  it('filters by name substring', () => {
    expect(filterFiles(files, '  BANN ').map((f) => f.id)).toEqual(['a', 'b']);
    expect(filterFiles(files, '')).toHaveLength(3);
  });
});

describe('validation', () => {
  it('validates email', () => {
    expect(validateEmail('')).toMatch(/Enter your email/);
    expect(validateEmail('nope')).toMatch(/valid email/);
    expect(validateEmail(' a@b.co ')).toBeNull();
  });
  it('requires 8+ char passwords', () => {
    expect(validatePassword('')).toMatch(/Enter/);
    expect(validatePassword('1234567')).toMatch(/8 characters/);
    expect(validatePassword('12345678')).toBeNull();
  });
});

describe('safeNext', () => {
  it('allows same-origin paths only', () => {
    expect(safeNext('/file/abc?x=1')).toBe('/file/abc?x=1');
    expect(safeNext(null)).toBe('/');
    expect(safeNext('https://evil.com')).toBe('/');
    expect(safeNext('//evil.com')).toBe('/');
    expect(safeNext('/\\evil.com')).toBe('/');
    expect(safeNext('javascript:alert(1)')).toBe('/');
    expect(safeNext('/login?next=/x')).toBe('/');
  });
});

describe('initials', () => {
  it('derives initials', () => {
    expect(initials('Ada Lovelace')).toBe('AL');
    expect(initials('  grace  brewster murray hopper ')).toBe('GH');
    expect(initials('param')).toBe('PA');
    expect(initials('')).toBe('?');
  });
});

describe('prefs', () => {
  it('reads allowed values and falls back', () => {
    writePref('t.view', 'list');
    expect(readPref('t.view', ['grid', 'list'], 'grid')).toBe('list');
    writePref('t.view', 'bogus');
    expect(readPref('t.view', ['grid', 'list'], 'grid')).toBe('grid');
  });
  it('never throws when storage is blocked', () => {
    const orig = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      expect(() => writePref('x', 'y')).not.toThrow();
      expect(readPref('x', ['y'], 'y')).toBe('y');
    } finally {
      Object.defineProperty(window, 'localStorage', orig);
    }
  });
});

describe('facetPattern', () => {
  it('is deterministic per seed and differs across seeds', () => {
    expect(facetPattern('file-1')).toEqual(facetPattern('file-1'));
    expect(facetPattern('file-1')).not.toEqual(facetPattern('file-2'));
  });
  it('makes 2 triangles per cell with weights in 0..1 and points inside the box', () => {
    const f = facetPattern('x', 6, 4, 240, 150);
    expect(f).toHaveLength(6 * 4 * 2);
    for (const t of f) {
      expect(t.weight).toBeGreaterThanOrEqual(0);
      expect(t.weight).toBeLessThanOrEqual(1);
      const pts = t.points.split(' ').map((p) => p.split(',').map(Number));
      expect(pts).toHaveLength(3);
      for (const [x, y] of pts) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(240);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(150);
      }
    }
  });
  it('seededRandom yields values in [0, 1)', () => {
    const r = seededRandom('s');
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('fileQueryString', () => {
  it('serialises only set fields', () => {
    expect(fileQueryString({})).toBe('');
    expect(fileQueryString({ recent: true })).toBe('?recent=1');
    expect(fileQueryString({ q: 'a b&c', trash: true, starred: false })).toBe('?q=a+b%26c&trash=1');
    expect(fileQueryString({ projectId: 'p1', sharedWithMe: true, sort: 'name' })).toBe('?projectId=p1&sharedWithMe=1&sort=name');
  });
});
