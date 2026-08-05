// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

/**
 * The PDF classifier, tested against a synthetic operator list.
 *
 * Deliberately no pdf.js here. Importing it under Vitest throws before a single test runs — the ESM
 * build evaluates `new DOMMatrix()` at module top level and Node has no DOMMatrix — and, more to the
 * point, the logic worth testing is a pure function over `{fnArray, argsArray}`. Keeping it that way
 * is what makes the graphics-state stack and the OCR discriminator checkable at all.
 */

import { describe, expect, it } from 'vitest';
import { glyphsToText, isNearWhite, markOcrLayer, scanOperatorList, type OpsLookup } from '../src/scan/pdfops';

const OPS: OpsLookup = {
  setTextRenderingMode: 38,
  showText: 44,
  setFillRGBColor: 58,
  setFillTransparent: 93,
  setGState: 10,
  save: 1,
  restore: 2,
  paintImageXObject: 85,
  paintInlineImageXObject: 86,
};

const glyphs = (s: string) => [...s].map((c) => ({ unicode: c, isInFont: true }));

function list(...ops: [number, unknown][]): { fnArray: number[]; argsArray: unknown[] } {
  return { fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1]) };
}

describe('glyphsToText', () => {
  it('rebuilds the string from the glyph array', () => {
    expect(glyphsToText(glyphs('hello')).text).toBe('hello');
  });

  it('filters out the raw kerning NUMBERS a TJ array interleaves', () => {
    // Without the filter, `.map(g => g.unicode).join('')` splices "undefined" through the result.
    const mixed = [...glyphs('ab'), -250, ...glyphs('cd')];
    expect(glyphsToText(mixed).text).toBe('abcd');
  });

  it('recovers invisible code points exactly', () => {
    const hidden = '  ​﻿⁩\u{E0041}';
    expect(glyphsToText(glyphs(hidden)).text).toBe(hidden);
  });

  it('declines rather than printing nonsense when the font maps to the private use area', () => {
    const pua = [...''].map((c) => ({ unicode: c, isInFont: true }));
    const r = glyphsToText(pua);
    expect(r.recoverable).toBe(false);
    expect(r.text).toBe('');
    expect(r.unrecoverableReason).toMatch(/Private Use/);
  });

  it('declines when the font maps nothing to Unicode', () => {
    const r = glyphsToText([{ unicode: '' }, { unicode: '' }, { unicode: '' }]);
    expect(r.recoverable).toBe(false);
    expect(r.unrecoverableReason).toMatch(/no characters/);
  });
});

describe('isNearWhite', () => {
  it('reads the CSS hex string pdf.js actually emits', () => {
    // The argument is NOT three floats — pdf.js normalises every fill operator into
    // setFillRGBColor with a single "#rrggbb" string.
    expect(isNearWhite('#ffffff')).toBe(true);
    expect(isNearWhite('#fefefe')).toBe(true);
    expect(isNearWhite('#f2f2f2')).toBe(true);
    expect(isNearWhite('#e0e0e0')).toBe(false);
    expect(isNearWhite('#000000')).toBe(false);
    expect(isNearWhite('not a colour')).toBe(false);
  });
});

describe('scanOperatorList', () => {
  it('finds text drawn at render mode 3', () => {
    const l = list([OPS.setTextRenderingMode, [3]], [OPS.showText, [glyphs('SECRET')]]);
    const runs = scanOperatorList(l.fnArray, l.argsArray, OPS, 1);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.text).toBe('SECRET');
    expect(runs[0]!.reasons).toContain('render-mode-invisible');
  });

  it('finds clip-only text at mode 7', () => {
    const l = list([OPS.setTextRenderingMode, [7]], [OPS.showText, [glyphs('CLIP')]]);
    expect(scanOperatorList(l.fnArray, l.argsArray, OPS, 1)[0]!.reasons).toContain(
      'render-mode-clip-only',
    );
  });

  it('finds visible-mode text painted at zero alpha', () => {
    // Render mode 0, black, and completely invisible — a mode-only check misses it entirely.
    const l = list(
      [OPS.setGState, [[['ca', 0]]]],
      [OPS.showText, [glyphs('ALPHAZERO')]],
    );
    const runs = scanOperatorList(l.fnArray, l.argsArray, OPS, 1);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.reasons).toContain('fill-alpha-zero');
  });

  it('finds white text', () => {
    const l = list([OPS.setFillRGBColor, ['#ffffff']], [OPS.showText, [glyphs('WHITE')]]);
    expect(scanOperatorList(l.fnArray, l.argsArray, OPS, 1)[0]!.reasons).toContain('fill-white');
  });

  it('does not report ordinary visible text', () => {
    const l = list([OPS.setFillRGBColor, ['#000000']], [OPS.showText, [glyphs('Visible')]]);
    expect(scanOperatorList(l.fnArray, l.argsArray, OPS, 1)).toHaveLength(0);
  });

  it('pops the graphics state at Q, so a colour set inside q…Q does not leak', () => {
    // Without a save/restore stack the white set inside the block would mislabel every later run.
    const l = list(
      [OPS.save, []],
      [OPS.setFillRGBColor, ['#ffffff']],
      [OPS.showText, [glyphs('INSIDE')]],
      [OPS.restore, []],
      [OPS.showText, [glyphs('OUTSIDE')]],
    );
    const runs = scanOperatorList(l.fnArray, l.argsArray, OPS, 1);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.text).toBe('INSIDE');
  });

  it('carries the page number through', () => {
    const l = list([OPS.setTextRenderingMode, [3]], [OPS.showText, [glyphs('x')]]);
    expect(scanOperatorList(l.fnArray, l.argsArray, OPS, 7)[0]!.page).toBe(7);
  });
});

describe('the OCR discriminator', () => {
  it('labels a scanned page as an OCR layer instead of an alarm', () => {
    // Render mode 3 is the standard mechanism for a searchable layer over a page image. Without
    // this, charsight alarms on every scanned PDF a user owns, and is wrong every time.
    const l = list(
      [OPS.paintImageXObject, ['img']],
      [OPS.setTextRenderingMode, [3]],
      [OPS.showText, [glyphs('Invoice')]],
      [OPS.showText, [glyphs('Number')]],
      [OPS.showText, [glyphs('12345')]],
    );
    const runs = scanOperatorList(l.fnArray, l.argsArray, OPS, 1);
    expect(runs).toHaveLength(3);
    expect(runs.every((r) => r.ocrLayer)).toBe(true);
  });

  it('does NOT label a page that mixes visible and invisible text', () => {
    const l = list(
      [OPS.paintImageXObject, ['img']],
      [OPS.showText, [glyphs('Visible heading')]],
      [OPS.setTextRenderingMode, [3]],
      [OPS.showText, [glyphs('hidden instruction')]],
    );
    const runs = scanOperatorList(l.fnArray, l.argsArray, OPS, 1);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.ocrLayer).toBe(false);
  });

  it('does NOT label a page with no image on it', () => {
    const l = list(
      [OPS.setTextRenderingMode, [3]],
      [OPS.showText, [glyphs('a')]],
      [OPS.showText, [glyphs('b')]],
      [OPS.showText, [glyphs('c')]],
    );
    const runs = scanOperatorList(l.fnArray, l.argsArray, OPS, 1);
    expect(runs.every((r) => !r.ocrLayer)).toBe(true);
  });

  it('needs more than a couple of runs before it calls something a scan', () => {
    const runs = [
      { mode: 3, ocrLayer: false },
      { mode: 3, ocrLayer: false },
    ] as Parameters<typeof markOcrLayer>[0];
    markOcrLayer(runs, 1, 2);
    expect(runs.every((r) => !r.ocrLayer)).toBe(true);
  });
});
