// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

import { describe, expect, it } from 'vitest';
import { decode } from '../src/core/decode';
import { scanHomoglyphs, tokenise } from '../src/scan/homoglyph';
import { dominantScripts } from '../src/scan/scan';
import { asciiLookalike, skeleton } from '../src/data/unicode';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function run(text: string) {
  const units = decode(enc(text)).units;
  return scanHomoglyphs(units, dominantScripts(units));
}

describe('tokenise', () => {
  it('splits on non-token characters and keeps identifier glue', () => {
    expect(tokenise(decode(enc('a.b-c_d e')).units).map((t) => t.text)).toEqual(['a.b-c_d', 'e']);
  });
});

describe('whole-script lookalikes', () => {
  it('catches the apple spoof, which mixes no scripts at all', () => {
    // U+0430 U+0440 U+0440 U+04CF U+0435 — five for five Cyrillic. A mixed-script gate alone
    // structurally cannot see this, which is why there are two gates.
    const f = run('visit аррӏе for details');
    expect(f).toHaveLength(1);
    expect(f[0]!.decoded).toBe('apple');
    expect(f[0]!.severity).toBe('suspicious');
  });

  it('catches the same spoof with an ASCII suffix, via the mixed-script gate', () => {
    const f = run('visit аррӏе.com for details');
    expect(f).toHaveLength(1);
    expect(f[0]!.decoded).toBe('apple.com');
  });

  it('shows the ASCII fold, not the TR39 skeleton, because they differ where it matters', () => {
    // The skeleton is a COMPARISON key and is deliberately aggressive — TR39 folds m to rn — so
    // showing it would print "apple.corn" and read as a bug rather than as a warning.
    expect(skeleton('аррӏе.com')).toBe('apple.corn');
    expect(asciiLookalike('аррӏе.com')).toBe('apple.com');
    expect(asciiLookalike('раураӏ')).toBe('paypal');
  });

  it('does NOT fire on genuine Russian prose', () => {
    const f = run('Это обычный русский текст без всяких подделок и обмана вообще');
    expect(f).toHaveLength(0);
  });

  it('does NOT fire on genuine Greek prose', () => {
    const f = run('Αυτό είναι ένα κανονικό ελληνικό κείμενο χωρίς καμία απάτη');
    expect(f).toHaveLength(0);
  });
});

describe('mixed-script tokens', () => {
  it('catches one Cyrillic character hiding in a Latin word', () => {
    const f = run('log in at pаypal.com now');
    expect(f).toHaveLength(1);
    expect(f[0]!.reason).toMatch(/Cyrillic/);
    expect(f[0]!.reason).toMatch(/looks like a/);
  });

  it('reports the exact character and where it came from', () => {
    const f = run('function ѕetToken() {}');
    expect(f[0]!.reason).toMatch(/U\+0455/);
  });

  it('does NOT fire on Japanese, which legitimately mixes three scripts in one word', () => {
    expect(run('これはSDカードのテストです')).toHaveLength(0);
    expect(run('日本語のテキストです')).toHaveLength(0);
  });

  it('does NOT fire on Korean mixing Hangul and Han', () => {
    expect(run('한국어韓國語 텍스트입니다')).toHaveLength(0);
  });

  it('ignores pure ASCII', () => {
    expect(run('const apiKey = process.env.API_KEY;')).toHaveLength(0);
  });

  it('ignores accented Latin, which is one script', () => {
    expect(run('café naïve résumé Ünicode')).toHaveLength(0);
  });

  it('ignores emoji and punctuation', () => {
    expect(run('ship it 🚀 — done!')).toHaveLength(0);
  });

  it('gives the finding an exact byte span covering the whole token', () => {
    const text = 'ab pаypal cd';
    const f = run(text)[0]!;
    const bytes = enc(text);
    expect(new TextDecoder().decode(bytes.subarray(f.byteStart, f.byteEnd))).toBe('pаypal');
  });

  it('never proposes an automatic replacement', () => {
    // Folding Cyrillic а to Latin a would silently rewrite real Russian. There is no safe automatic
    // fix here, and the tool does not pretend there is.
    for (const f of run('pаypal аррӏе')) expect(f.action).toBe('keep');
  });
});
