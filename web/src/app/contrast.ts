// Picks readable text for an arbitrary background (user avatar colors are not under our control).
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

function luminance(hex: string): number {
  let h = hex.slice(1);
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** WCAG contrast ratio between two `#rgb`/`#rrggbb` colors (1..21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** White or near-black, whichever reads better on `bg`. Unknown formats fall back to white. */
export function readableTextOn(bg: string): string {
  if (!HEX.test(bg)) return '#ffffff';
  const dark = '#1b1a2e';
  return contrastRatio('#ffffff', bg) >= contrastRatio(dark, bg) ? '#ffffff' : dark;
}

function mixWithBlack(hex: string, amount: number): string {
  let h = hex.slice(1);
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  const f = (v: number) => Math.round(v * (1 - amount)).toString(16).padStart(2, '0');
  return `#${f((n >> 16) & 255)}${f((n >> 8) & 255)}${f(n & 255)}`;
}

/**
 * Background + text pair for a user-chosen color: keeps the color when white or near-black text reaches 4.5:1,
 * otherwise darkens it slightly (identity colors only need to stay recognisable) until white text does.
 */
export function badgeColors(bg: string): { background: string; color: string } {
  if (!HEX.test(bg)) return { background: bg, color: '#ffffff' };
  const text = readableTextOn(bg);
  if (contrastRatio(text, bg) >= 4.5) return { background: bg, color: text };
  for (let a = 0.05; a < 0.9; a += 0.05) {
    const darker = mixWithBlack(bg, a);
    if (contrastRatio('#ffffff', darker) >= 4.5) return { background: darker, color: '#ffffff' };
  }
  return { background: '#000000', color: '#ffffff' };
}
