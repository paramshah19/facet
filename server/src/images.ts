// Image type sniffing (magic bytes) and dimension parsing from headers. No native dependencies.

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'image/svg+xml';

export interface ImageInfo {
  mime: ImageMime;
  width: number;
  height: number;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(buf: Uint8Array, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  return bytes.every((b, i) => buf[offset + i] === b);
}

function ascii(buf: Uint8Array, start: number, len: number): string {
  return String.fromCharCode(...buf.subarray(start, start + len));
}

export function isPng(buf: Uint8Array): boolean {
  return startsWith(buf, PNG_SIG);
}

function pngSize(buf: Uint8Array): [number, number] | null {
  // signature (8) + IHDR length (4) + "IHDR" (4) + width (4) + height (4)
  if (buf.length < 24 || ascii(buf, 12, 4) !== 'IHDR') return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return [dv.getUint32(16), dv.getUint32(20)];
}

function gifSize(buf: Uint8Array): [number, number] | null {
  if (buf.length < 10) return null;
  return [buf[6] | (buf[7] << 8), buf[8] | (buf[9] << 8)];
}

function jpegSize(buf: Uint8Array): [number, number] | null {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    // standalone markers without a length
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = (buf[i + 2] << 8) | buf[i + 3];
    if (len < 2) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const height = (buf[i + 5] << 8) | buf[i + 6];
      const width = (buf[i + 7] << 8) | buf[i + 8];
      return [width, height];
    }
    i += 2 + len;
  }
  return null;
}

function webpSize(buf: Uint8Array): [number, number] | null {
  if (buf.length < 30) return null;
  const chunk = ascii(buf, 12, 4);
  if (chunk === 'VP8 ') {
    // frame tag (3) + start code 9d 01 2a, then 14-bit width/height
    if (!startsWith(buf, [0x9d, 0x01, 0x2a], 23)) return null;
    return [(buf[26] | (buf[27] << 8)) & 0x3fff, (buf[28] | (buf[29] << 8)) & 0x3fff];
  }
  if (chunk === 'VP8L') {
    if (buf[20] !== 0x2f) return null;
    const b0 = buf[21];
    const b1 = buf[22];
    const b2 = buf[23];
    const b3 = buf[24];
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return [width, height];
  }
  if (chunk === 'VP8X') {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return [width, height];
  }
  return null;
}

/** Strips BOM, XML declaration, comments and doctype; returns the root `<svg ...>` tag or null. */
function svgRootTag(buf: Uint8Array): string | null {
  let text = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, 64 * 1024));
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let rest = text.trimStart();
  for (let guard = 0; guard < 50; guard++) {
    if (rest.startsWith('<?')) {
      const end = rest.indexOf('?>');
      if (end < 0) return null;
      rest = rest.slice(end + 2).trimStart();
    } else if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->');
      if (end < 0) return null;
      rest = rest.slice(end + 3).trimStart();
    } else if (rest.startsWith('<!DOCTYPE') || rest.startsWith('<!doctype')) {
      const end = rest.indexOf('>');
      if (end < 0) return null;
      rest = rest.slice(end + 1).trimStart();
    } else break;
  }
  const m = /^<svg(?=[\s>/])[^>]*>/i.exec(rest);
  return m ? m[0] : null;
}

function svgLength(tag: string, attr: string): number | null {
  const m = new RegExp(`\\s${attr}\\s*=\\s*["']\\s*([0-9.]+)\\s*(px)?\\s*["']`, 'i').exec(tag);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function svgSize(tag: string): [number, number] {
  let w = svgLength(tag, 'width');
  let h = svgLength(tag, 'height');
  const vb = /\sviewBox\s*=\s*["']\s*([-0-9.eE]+)[\s,]+([-0-9.eE]+)[\s,]+([0-9.eE]+)[\s,]+([0-9.eE]+)\s*["']/i.exec(tag);
  const vw = vb ? Number(vb[3]) : NaN;
  const vh = vb ? Number(vb[4]) : NaN;
  if (vb && vw > 0 && vh > 0) {
    if (w === null && h === null) [w, h] = [vw, vh];
    else if (w === null) w = (h! * vw) / vh;
    else if (h === null) h = (w * vh) / vw;
  }
  // browsers' default size for a replaced element without intrinsic size
  return [Math.round(w ?? 300), Math.round(h ?? 150)];
}

/** Detects the real image type from content. Returns null for anything that is not a supported image. */
export function sniffImage(buf: Uint8Array): ImageInfo | null {
  let mime: ImageMime | null = null;
  let size: [number, number] | null = null;
  if (isPng(buf)) {
    mime = 'image/png';
    size = pngSize(buf);
  } else if (startsWith(buf, [0xff, 0xd8, 0xff])) {
    mime = 'image/jpeg';
    size = jpegSize(buf);
  } else if (buf.length >= 6 && (ascii(buf, 0, 6) === 'GIF87a' || ascii(buf, 0, 6) === 'GIF89a')) {
    mime = 'image/gif';
    size = gifSize(buf);
  } else if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WEBP') {
    mime = 'image/webp';
    size = webpSize(buf);
  } else {
    const tag = svgRootTag(buf);
    if (tag) {
      mime = 'image/svg+xml';
      size = svgSize(tag);
    }
  }
  if (!mime || !size || !(size[0] > 0) || !(size[1] > 0)) return null;
  return { mime, width: size[0], height: size[1] };
}
