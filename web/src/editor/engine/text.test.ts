import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_STYLE, FacetDoc, type SceneNode } from '@facet/shared';
import { applyTextCase, autoSizeText, fontString, layoutText, lineHeightPx, setTextMeasurer, wrapParagraph } from './text';

// every character is 10px wide at any font size, so wrapping is deterministic
beforeEach(() => setTextMeasurer((t) => [...t].length * 10));
afterEach(() => setTextMeasurer(null));

function textNode(over: Partial<SceneNode>): SceneNode {
  const doc = FacetDoc.create();
  const page = doc.getPages()[0].id;
  const id = doc.createNode({ ...over, type: 'text', parentId: page });
  return doc.getNode(id)!;
}

const style = { ...DEFAULT_TEXT_STYLE, fontSize: 10 };

describe('wrapParagraph', () => {
  it('wraps at word boundaries', () => {
    expect(wrapParagraph('aaa bbb ccc', style, 70)).toEqual(['aaa bbb', 'ccc']);
  });
  it('keeps everything on one line when it fits', () => {
    expect(wrapParagraph('aa bb', style, 100)).toEqual(['aa bb']);
  });
  it('breaks words wider than the box', () => {
    expect(wrapParagraph('abcdefghij', style, 40)).toEqual(['abcd', 'efgh', 'ij']);
  });
  it('returns one empty line for an empty paragraph', () => {
    expect(wrapParagraph('', style, 40)).toEqual(['']);
  });
});

describe('layoutText', () => {
  it('auto width never wraps and reports the natural width', () => {
    const n = textNode({ characters: 'hello world', textAutoResize: 'width', width: 1, textStyle: style });
    const l = layoutText(n);
    expect(l.lines).toHaveLength(1);
    expect(l.width).toBe(110);
    expect(l.height).toBe(lineHeightPx(style));
  });
  it('splits on newlines in auto width', () => {
    const n = textNode({ characters: 'a\nbb\n', textAutoResize: 'width', textStyle: style });
    const l = layoutText(n);
    expect(l.lines.map((x) => x.text)).toEqual(['a', 'bb', '']);
    expect(l.width).toBe(20);
  });
  it('fixed width wraps and grows in height', () => {
    const n = textNode({ characters: 'aaa bbb ccc', textAutoResize: 'height', width: 70, height: 12, textStyle: style });
    const l = layoutText(n);
    expect(l.lines).toHaveLength(2);
    expect(l.height).toBe(2 * lineHeightPx(style));
    expect(autoSizeText(n)).toEqual({ width: 70, height: 24 });
  });
  it('aligns lines inside the box', () => {
    const base = { characters: 'ab', textAutoResize: 'none' as const, width: 100, height: 20 };
    const center = layoutText(textNode({ ...base, textStyle: { ...style, textAlign: 'center' } }));
    const right = layoutText(textNode({ ...base, textStyle: { ...style, textAlign: 'right' } }));
    expect(center.lines[0].x).toBe(40);
    expect(right.lines[0].x).toBe(80);
  });
  it('applies letter spacing and vertical alignment', () => {
    const spaced = layoutText(textNode({ characters: 'abc', textAutoResize: 'width', textStyle: { ...style, letterSpacing: 2 } }));
    expect(spaced.width).toBe(36);
    const top = layoutText(textNode({ characters: 'a', textAutoResize: 'none', width: 50, height: 100, textStyle: style }));
    const mid = layoutText(textNode({ characters: 'a', textAutoResize: 'none', width: 50, height: 100, textStyle: { ...style, verticalAlign: 'middle' } }));
    expect(mid.lines[0].y - top.lines[0].y).toBeCloseTo((100 - lineHeightPx(style)) / 2);
  });
  it('auto width autoSize fits the content', () => {
    const n = textNode({ characters: 'abcd', textAutoResize: 'width', width: 1, height: 1, textStyle: style });
    expect(autoSizeText(n)).toEqual({ width: 40, height: 12 });
    expect(autoSizeText({ ...n, textAutoResize: 'none' })).toBeNull();
  });
});

describe('helpers', () => {
  it('applyTextCase', () => {
    expect(applyTextCase('Hello world', 'upper')).toBe('HELLO WORLD');
    expect(applyTextCase('Hello World', 'lower')).toBe('hello world');
    expect(applyTextCase('hello big world', 'title')).toBe('Hello Big World');
  });
  it('fontString builds a CSS font shorthand', () => {
    expect(fontString({ ...DEFAULT_TEXT_STYLE, fontFamily: 'Inter', fontSize: 14, fontWeight: 600, italic: true })).toBe(
      'italic 600 14px "Inter", system-ui, sans-serif',
    );
  });
});
