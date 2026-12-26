// Fractional indexing: string keys that sort lexicographically and always leave room between
// two neighbours, so reordering only rewrites the moved node (safe for concurrent editing).
// Keys are base-62 fractions in [0, 1), digits ordered by ASCII: 0-9 < A-Z < a-z.

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

function digit(ch: string): number {
  const i = DIGITS.indexOf(ch);
  if (i < 0) throw new Error(`invalid fractional key character "${ch}"`);
  return i;
}

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? digit(a[0]) : 0;
  const db = b !== null ? digit(b[0]) : BASE;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da] + midpoint(a.slice(1), null);
}

function validate(key: string): void {
  if (key === '' || key.endsWith('0')) throw new Error(`invalid fractional key "${key}"`);
  for (const ch of key) digit(ch);
}

/** Returns a key strictly between `a` and `b`. `null` means "before everything" / "after everything". */
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null) validate(a);
  if (b !== null) validate(b);
  if (a !== null && b !== null && a >= b) throw new Error(`keyBetween: ${a} >= ${b}`);
  return midpoint(a ?? '', b);
}

/** Returns `n` ascending keys strictly between `a` and `b`. */
export function keysBetween(a: string | null, b: string | null, n: number): string[] {
  const out: string[] = [];
  let prev = a;
  for (let i = 0; i < n; i++) {
    prev = keyBetween(prev, b);
    out.push(prev);
  }
  return out;
}
