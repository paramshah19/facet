import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_STYLE, FacetDoc, dropShadow, solid, type SceneNode } from '@facet/shared';
import { setTextMeasurer } from '../engine/text';
import { exportBounds, resolveExportIds, serializeSvg, SvgPathBuilder } from './svg';

beforeAll(() => setTextMeasurer((text, font) => text.length * parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)![1]) * 0.5));
afterAll(() => setTextMeasurer(null));

function setup() {
  const doc = FacetDoc.create();
  const pageId = doc.getPages()[0].id;
  const add = (init: Omit<Partial<SceneNode>, 'parentId'> & { type: SceneNode['type'] }, parentId = pageId) =>
    doc.createNode({ ...init, parentId });
  return { doc, pageId, add };
}

function parse(svg: string): Document {
  const d = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(d.getElementsByTagName('parsererror')).toHaveLength(0);
  return d;
}

describe('SvgPathBuilder', () => {
  it('converts canvas arcTo corners to SVG arcs with the right sweep', () => {
    const b = new SvgPathBuilder();
    b.moveTo(0, 0);
    b.lineTo(90, 0);
    b.arcTo(100, 0, 100, 10, 10);
    expect(b.toString()).toBe('M0 0L90 0L90 0A10 10 0 0 1 100 10');
  });

  it('writes full ellipses as two arcs', () => {
    const b = new SvgPathBuilder();
    b.ellipse(50, 25, 50, 25);
    expect(b.toString()).toBe('M100 25A50 25 0 1 1 0 25A50 25 0 1 1 100 25');
  });
});

describe('serializeSvg', () => {
  it('produces a well-formed document sized to the bounds', () => {
    const { doc, add } = setup();
    const r = add({ type: 'rectangle', x: 10, y: 20, width: 100, height: 50, fills: [solid('#ff0000')] });
    const { svg, bounds } = serializeSvg(doc, [r]);
    expect(bounds).toEqual({ x: 10, y: 20, width: 100, height: 50 });
    const d = parse(svg);
    const root = d.documentElement;
    expect(root.getAttribute('width')).toBe('100');
    expect(root.getAttribute('viewBox')).toBe('0 0 100 50');
    // node at its page position, shifted by -bounds
    expect(svg).toContain('<g transform="translate(-10 -20)"><g data-name="Rectangle" transform="translate(10 20)">');
    expect(svg).toContain('<path d="M0 0H100V50H0Z" fill="#ff0000"/>');
  });

  it('writes rounded corners as arcs', () => {
    const { doc, add } = setup();
    const r = add({ type: 'rectangle', width: 100, height: 50, cornerRadius: 8 });
    const { svg } = serializeSvg(doc, [r]);
    expect(svg).toContain('A8 8 0 0 1 100 8');
  });

  it('serializes linear and radial gradients with stops', () => {
    const { doc, add } = setup();
    const r = add({
      type: 'rectangle',
      width: 100,
      height: 100,
      fills: [
        {
          type: 'linear',
          angle: 0,
          opacity: 1,
          visible: true,
          stops: [
            { position: 1, color: '#0000ff', opacity: 0.5 },
            { position: 0, color: '#ff0000', opacity: 1 },
          ],
        },
        {
          type: 'radial',
          angle: 0,
          opacity: 0.5,
          visible: true,
          stops: [
            { position: 0, color: '#ffffff', opacity: 1 },
            { position: 1, color: '#000000', opacity: 1 },
          ],
        },
      ],
    });
    const { svg } = serializeSvg(doc, [r]);
    const d = parse(svg);
    const lin = d.getElementsByTagName('linearGradient')[0];
    expect(lin.getAttribute('x1')).toBe('0');
    expect(lin.getAttribute('x2')).toBe('100');
    expect(lin.getAttribute('y1')).toBe('50');
    const stops = [...lin.getElementsByTagName('stop')].map((s) => [s.getAttribute('offset'), s.getAttribute('stop-color'), s.getAttribute('stop-opacity')]);
    expect(stops).toEqual([
      ['0', '#ff0000', null],
      ['1', '#0000ff', '0.5'],
    ]);
    const rad = d.getElementsByTagName('radialGradient')[0];
    expect(rad.getAttribute('gradientTransform')).toBe('matrix(100 0 0 100 0 0)');
    expect(svg).toMatch(/fill="url\(#g\d+\)" fill-opacity="0.5"/);
  });

  it('falls back to a linear gradient for angular paints without a conic renderer', () => {
    const { doc, add } = setup();
    const r = add({
      type: 'ellipse',
      width: 40,
      height: 40,
      fills: [{ type: 'angular', angle: 0, opacity: 1, visible: true, stops: [{ position: 0, color: '#ff0000', opacity: 1 }] }],
    });
    expect(serializeSvg(doc, [r]).svg).toContain('<linearGradient');
    const withImage = serializeSvg(doc, [r], { conicImage: () => 'data:image/png;base64,AAAA' }).svg;
    expect(withImage).toContain('<image href="data:image/png;base64,AAAA"');
    expect(withImage).toContain('clip-path="url(#c');
  });

  it('writes one tspan per wrapped line using the engine text layout', () => {
    const { doc, add } = setup();
    // measurer: 0.5 × 10px = 5px per char; width 40 fits one 5-letter word per line
    const t = add({
      type: 'text',
      characters: 'hello world again',
      width: 40,
      height: 40,
      textAutoResize: 'height',
      textStyle: { ...DEFAULT_TEXT_STYLE, fontFamily: 'Inter', fontSize: 10, fontWeight: 600, italic: true, lineHeight: 12, letterSpacing: 0, textAlign: 'left', verticalAlign: 'top', textDecoration: 'underline', textCase: 'upper' },
      fills: [solid('#112233')],
    });
    const { svg } = serializeSvg(doc, [t]);
    const d = parse(svg);
    const spans = [...d.getElementsByTagName('tspan')];
    expect(spans.map((s) => s.textContent)).toEqual(['HELLO', 'WORLD', 'AGAIN']);
    const ys = spans.map((s) => Number(s.getAttribute('y')));
    expect(ys[1] - ys[0]).toBeCloseTo(12, 1);
    expect(ys[2] - ys[1]).toBeCloseTo(12, 1);
    expect(ys[0]).toBeGreaterThan(8);
    expect(ys[0]).toBeLessThan(11);
    const text = d.getElementsByTagName('text')[0];
    expect(text.getAttribute('font-weight')).toBe('600');
    expect(text.getAttribute('font-style')).toBe('italic');
    expect(text.getAttribute('text-decoration')).toBe('underline');
    expect(text.getAttribute('fill')).toBe('#112233');
    expect(text.getAttribute('font-family')).toContain('Inter');
  });

  it('escapes text and names', () => {
    const { doc, add } = setup();
    const t = add({ type: 'text', name: 'a<b>&"c"', characters: '<script>&', fills: [solid('#000000')] });
    const { svg } = serializeSvg(doc, [t]);
    parse(svg);
    expect(svg).toContain('&lt;script&gt;&amp;');
    expect(svg).toContain('data-name="a&lt;b&gt;&amp;&quot;c&quot;"');
  });

  it('encodes rotation and flips as a matrix', () => {
    const { doc, add } = setup();
    const r = add({ type: 'rectangle', x: 0, y: 0, width: 100, height: 100, rotation: 90, flipX: true });
    const { svg } = serializeSvg(doc, [r], { bounds: { x: 0, y: 0, width: 100, height: 100 } });
    // translate(50,50)·rotate(90)·scale(-1,1)·translate(-50,-50)
    expect(svg).toContain('transform="matrix(0 -1 -1 0 100 100)"');
  });

  it('nests children with their own transforms and clips frame content', () => {
    const { doc, add } = setup();
    const f = add({ type: 'frame', x: 100, y: 100, width: 200, height: 100, clipContent: true });
    add({ type: 'ellipse', x: 10, y: 20, width: 30, height: 30 }, f);
    const hidden = add({ type: 'rectangle', visible: false, fills: [solid('#00ff00')] }, f);
    const { svg } = serializeSvg(doc, [f]);
    const d = parse(svg);
    expect(d.getElementsByTagName('clipPath')).toHaveLength(1);
    expect(svg).toMatch(/<g clip-path="url\(#c\d+\)"><g data-name="Ellipse" transform="translate\(10 20\)">/);
    expect(svg).not.toContain('#00ff00');
    expect(hidden).toBeTruthy();
  });

  it('writes opacity, blend mode and layer blur', () => {
    const { doc, add } = setup();
    const r = add({
      type: 'rectangle',
      opacity: 0.4,
      blendMode: 'multiply',
      effects: [{ type: 'layer-blur', visible: true, color: '#000000', opacity: 1, x: 0, y: 0, blur: 8, spread: 0 }],
    });
    const { svg } = serializeSvg(doc, [r]);
    expect(svg).toContain('opacity="0.4"');
    expect(svg).toContain('style="mix-blend-mode:multiply"');
    expect(svg).toMatch(/filter="url\(#f\d+\)"/);
    expect(svg).toContain('<feGaussianBlur stdDeviation="4"/>');
  });

  it('draws drop shadows behind the fill and grows the export bounds', () => {
    const { doc, add } = setup();
    const r = add({ type: 'rectangle', width: 100, height: 100, effects: [{ ...dropShadow(), x: 0, y: 10, blur: 20, spread: 2 }] });
    const { svg, bounds } = serializeSvg(doc, [r]);
    expect(bounds).toEqual({ x: -22, y: -12, width: 144, height: 144 });
    const shadowAt = svg.indexOf('transform="translate(0 10)" filter=');
    const fillAt = svg.indexOf('fill="#d9d9d9"');
    expect(shadowAt).toBeGreaterThan(-1);
    expect(shadowAt).toBeLessThan(fillAt);
    expect(svg).toContain('fill-opacity="0.25"');
    expect(svg).toContain('translate(-2 -2)'); // spread grows the rect
  });

  it('emits inner shadows as a masked, clipped ring', () => {
    const { doc, add } = setup();
    const r = add({ type: 'rectangle', effects: [{ ...dropShadow(), type: 'inner-shadow' }] });
    const d = parse(serializeSvg(doc, [r]).svg);
    expect(d.getElementsByTagName('mask')).toHaveLength(1);
  });

  it('emulates stroke alignment', () => {
    const { doc, add } = setup();
    const inside = add({ type: 'rectangle', strokes: [solid('#000000')], strokeWidth: 4, strokeAlign: 'inside' });
    const outside = add({ type: 'rectangle', strokes: [solid('#000000')], strokeWidth: 4, strokeAlign: 'outside', strokeDash: [4, 2], strokeCap: 'round' });
    const center = add({ type: 'rectangle', strokes: [solid('#000000')], strokeWidth: 4, strokeAlign: 'center' });
    const si = serializeSvg(doc, [inside]).svg;
    expect(si).toMatch(/<g clip-path="url\(#c\d+\)"><path d="M0 0H100V100H0Z" fill="none" stroke="#000000" stroke-width="8"/);
    const so = serializeSvg(doc, [outside]).svg;
    expect(so).toContain('clip-rule="evenodd"');
    expect(so).toContain('stroke-dasharray="4 2"');
    expect(so).toContain('stroke-linecap="round"');
    const sc = serializeSvg(doc, [center]).svg;
    expect(sc).toContain('stroke-width="4"');
    expect(sc).not.toContain('clip-path');
  });

  it('inlines image fills with the scale mode geometry', () => {
    const { doc, add } = setup();
    const r = add({ type: 'rectangle', width: 100, height: 50, fills: [{ type: 'image', assetId: 'a1', scaleMode: 'fit', opacity: 1, visible: true }] });
    const images = new Map([['a1', { href: 'data:image/png;base64,QUJD', width: 200, height: 200 }]]);
    const { svg } = serializeSvg(doc, [r], { images });
    expect(svg).toContain('<image href="data:image/png;base64,QUJD" x="25" y="0" width="50" height="50"');
    const missing = serializeSvg(doc, [r]).svg;
    expect(missing).toContain('fill="#e6e5ee"');
  });

  it('paints a background when asked', () => {
    const { doc, add } = setup();
    const r = add({ type: 'rectangle' });
    expect(serializeSvg(doc, [r], { background: '#ffffff' }).svg).toContain('<rect width="100" height="100" fill="#ffffff"/>');
  });
});

describe('export helpers', () => {
  it('resolveExportIds uses top-level page nodes when nothing is selected', () => {
    const { doc, pageId, add } = setup();
    const a = add({ type: 'frame' });
    const child = add({ type: 'rectangle' }, a);
    const b = add({ type: 'rectangle' });
    expect(resolveExportIds(doc, pageId, [])).toEqual([a, b]);
    expect(resolveExportIds(doc, pageId, [child, a])).toEqual([a]);
  });

  it('exportBounds unions nodes in page space, including outside strokes', () => {
    const { doc, add } = setup();
    const a = add({ type: 'rectangle', x: 0, y: 0, width: 10, height: 10 });
    const b = add({ type: 'rectangle', x: 50, y: 50, width: 10, height: 10, strokes: [solid('#000000')], strokeWidth: 2, strokeAlign: 'outside' });
    expect(exportBounds(doc, [a, b])).toEqual({ x: 0, y: 0, width: 62, height: 62 });
  });
});

describe('serializeSvg: untrusted document values', () => {
  const evil = '#000"/><script>alert(1)</script><rect onload="alert(2)" fill="';

  it('never writes attacker-controlled colors or enums into attributes', () => {
    const { doc, pageId, add } = setup();
    const id = add({
      type: 'rectangle',
      width: 40,
      height: 40,
      fills: [{ type: 'solid', color: evil, opacity: 1, visible: true }],
      strokes: [{ type: 'linear', angle: 0, opacity: 1, visible: true, stops: [{ position: 0, color: evil, opacity: 1 }, { position: 1, color: '#fff', opacity: 1 }] }],
      strokeWidth: 2,
      strokeCap: 'round" onload="alert(3)' as never,
      strokeJoin: 'bevel" onload="alert(4)' as never,
      blendMode: 'multiply;background:url(javascript:alert(5))' as never,
      effects: [{ type: 'drop-shadow', color: evil, x: 1, y: 1, blur: 2, spread: 0, opacity: 1, visible: true }],
    } as never);
    const { svg } = serializeSvg(doc, [id], { background: evil });
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/onload/i);
    expect(svg).not.toMatch(/javascript:/i);
    // still well-formed, and no element other than the expected SVG shapes was injected
    const d = parse(svg);
    expect(d.getElementsByTagName('script')).toHaveLength(0);
    for (const el of Array.from(d.getElementsByTagName('*'))) {
      for (const a of Array.from(el.attributes)) expect(a.name.startsWith('on')).toBe(false);
    }
    expect(pageId).toBeTruthy();
  });

  it('keeps legitimate colors', () => {
    const { doc, add } = setup();
    const id = add({ type: 'rectangle', width: 10, height: 10, fills: [{ type: 'solid', color: '#ff8800', opacity: 1, visible: true }] } as never);
    expect(serializeSvg(doc, [id]).svg).toContain('fill="#ff8800"');
  });
});
