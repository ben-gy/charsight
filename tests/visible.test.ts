// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

import { describe, expect, it } from 'vitest';
import { chipLabel, describeCodePoint, escapeHtml, hexDump, safeHtmlText, visibleText } from '../src/core/visible';
import { blockOf, charName, generalCategory, scriptDisplayName, scriptOf, UCD_VERSION } from '../src/data/unicode';
import {
  BIDI_NAMES,
  INTERLINEAR,
  INVISIBLE_FILLERS,
  INVISIBLE_MATH,
  LINE_SEPARATORS,
  SPACE_LIKE,
  TYPOGRAPHIC,
  ZERO_WIDTH,
} from '../src/scan/catalogue';

describe('visibleText', () => {
  it('leaves ordinary text alone', () => {
    expect(visibleText('hello world')).toBe('hello world');
  });

  it('leaves formatting characters alone, because chipping them makes evidence unreadable', () => {
    // An em dash and a curly quote are visible and harmless in a report. Rendering them as
    // `café ‹‹U+2014›› naïve` would be a real cost for no benefit — the point of chipping is to
    // neutralise what is invisible or what reorders, not to annotate typography.
    expect(visibleText('café — naïve “quoted”')).toBe('café — naïve “quoted”');
  });

  it('turns a bidi override into a token that cannot reorder anything', () => {
    // This is the whole reason the function exists: escaping stops < and &, and does nothing at all
    // to U+202E, which would then reorder the report's own prose in the reader's browser.
    const out = visibleText('a‮b');
    expect(out).toBe('a‹‹RLO››b');
    expect(out).not.toContain('‮');
  });

  it('turns a tag payload into readable tokens', () => {
    const out = visibleText('\u{E0048}\u{E0069}');
    expect(out).toContain('U+E0048');
    for (const ch of out) expect(ch.codePointAt(0)!).toBeLessThan(0xe0000);
  });

  it('marks zero-widths', () => {
    expect(visibleText('a​b')).toBe('a‹‹U+200B››b');
  });

  it('optionally marks tab and newline, for a CSV cell', () => {
    expect(visibleText('a\tb', { chipAsciiWhitespace: true })).toBe('a‹‹TAB››b');
    expect(visibleText('a\tb')).toBe('a\tb');
  });
});

describe('chipLabel', () => {
  it('uses the conventional abbreviation for a bidi control', () => {
    expect(chipLabel(0x202e)).toBe('RLO');
    expect(chipLabel(0x2069)).toBe('PDI');
  });

  it('uses the code point for everything else', () => {
    expect(chipLabel(0x200b)).toBe('U+200B');
  });
});

describe('describeCodePoint', () => {
  it('names the characters the tool reports', () => {
    expect(describeCodePoint(0x200b)).toBe('U+200B ZERO WIDTH SPACE');
    expect(describeCodePoint(0x00a0)).toBe('U+00A0 NO-BREAK SPACE');
    expect(describeCodePoint(0xe0041)).toContain('TAG LATIN CAPITAL LETTER A');
  });

  it('names a control character properly rather than printing <control>', () => {
    // UnicodeData.txt gives '<control>' as the name; the Unicode 1.0 name field is the only
    // human-readable label these have.
    expect(describeCodePoint(0x0d)).toBe('U+000D CARRIAGE RETURN (CR)');
    expect(describeCodePoint(0x00)).toBe('U+0000 NULL');
    expect(describeCodePoint(0x1b)).toBe('U+001B ESCAPE');
  });

  it('falls back to the bare code point where no name is shipped', () => {
    expect(describeCodePoint(0x4e2d)).toBe('U+4E2D');
  });
});

describe('every character the catalogue can report has a name', () => {
  // A tool whose pitch is "it tells you what that character is" printing a bare U+FE0F is a silent
  // failure, and the general-category sweep in the table builder misses the Mn, Lo and So members
  // of the catalogue. This test is what keeps the explicit list in build-unicode-tables.mjs honest.
  const CATALOGUE = [
    ...ZERO_WIDTH,
    ...SPACE_LIKE.keys(),
    ...INVISIBLE_FILLERS,
    ...INVISIBLE_MATH,
    ...INTERLINEAR,
    ...LINE_SEPARATORS,
    ...BIDI_NAMES.keys(),
    ...TYPOGRAPHIC.keys(),
    0x00ad,
    0xfe00,
    0xfe0e,
    0xfe0f,
    0xe0100,
    0xe01ef,
    0xe0001,
    0xe0041,
    0xe007f,
    0x206a,
    0x206f,
    0x0000,
    0x001b,
    0x007f,
    0x0085,
  ];

  it.each(CATALOGUE)('%i is named, or is genuinely unassigned', (cp) => {
    // A reserved code point such as U+2065 has no Unicode name to ship, and inventing one would be
    // worse than showing the code point. So the contract is: every ASSIGNED character charsight can
    // report carries its real name, and the ones that do not are unassigned as a matter of fact.
    const label = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
    if (generalCategory(cp) === 'Cn') {
      expect(describeCodePoint(cp), label).toBe(label);
    } else {
      expect(charName(cp), label).not.toBeNull();
    }
  });
});

describe('safeHtmlText', () => {
  it('chips BEFORE it escapes, so nothing live reaches the output', () => {
    const out = safeHtmlText('<b>‮hi</b>');
    expect(out).toContain('&lt;b&gt;');
    expect(out).toContain('RLO');
    expect(out).not.toContain('‮');
    expect(out).not.toContain('<b>');
  });
});

describe('escapeHtml / hexDump', () => {
  it('escapes the five characters that matter', () => {
    expect(escapeHtml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&#39;');
  });

  it('dumps the bytes losslessly', () => {
    expect(hexDump('AB')).toBe('41 42');
    expect(hexDump('€')).toBe('e2 82 ac');
  });
});

describe('the shipped Unicode tables', () => {
  it('report a version', () => {
    expect(UCD_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('resolve blocks and scripts', () => {
    expect(blockOf(0x200b)).toBe('General Punctuation');
    expect(blockOf(0x4e2d)).toBe('CJK Unified Ideographs');
    expect(scriptDisplayName(scriptOf(0x0430))).toBe('Cyrillic');
    expect(scriptDisplayName(scriptOf(0x0041))).toBe('Latin');
    expect(scriptDisplayName(scriptOf(0x3042))).toBe('Hiragana');
  });

  it('name the characters this tool exists to explain', () => {
    expect(charName(0x202e)).toBe('RIGHT-TO-LEFT OVERRIDE');
    expect(charName(0x3164)).toBe('HANGUL FILLER');
    expect(charName(0xfe0f)).toBe('VARIATION SELECTOR-16');
    expect(charName(0x2800)).toBe('BRAILLE PATTERN BLANK');
  });
});
