// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

import { describe, expect, it } from 'vitest';
import { spliceBytes } from '../src/core/bytes';
import { decode } from '../src/core/decode';
import { DEFAULT_POLICY, effectiveAction, planEdits, type Policy } from '../src/scan/policy';
import { dominantScripts, scan } from '../src/scan/scan';
import type { FileKind, Finding } from '../src/scan/types';
import { expectedCodePoints, verifyDecodedSequence, verifyUntouchedBytes } from '../src/scan/verify';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function analyse(text: string, fileKind: FileKind = 'unknown'): { bytes: Uint8Array; findings: Finding[] } {
  const bytes = enc(text);
  const d = decode(bytes);
  const findings = scan(d.units, {
    fileKind,
    dominantScripts: dominantScripts(d.units),
    bomLength: d.bomLength,
  }).findings;
  return { bytes, findings };
}

const policy = (over: Partial<Policy>): Policy => ({ ...DEFAULT_POLICY, byCodePoint: new Map(), ...over });

describe('effectiveAction', () => {
  it('NEVER edits an expected finding, whatever the profile says', () => {
    const { findings } = analyse('👨‍👩‍👧');
    const zwj = findings.filter((f) => f.cp === 0x200d);
    expect(zwj.length).toBeGreaterThan(0);
    for (const f of zwj) {
      expect(effectiveAction(f, policy({ profile: 'strict' }))).toBe('keep');
      expect(effectiveAction(f, policy({ overrides: { 'zero-width': 'remove' } }))).toBe('keep');
      expect(
        effectiveAction(f, policy({ byCodePoint: new Map([[0x200d, 'remove' as const]]) })),
      ).toBe('keep');
    }
  });

  it('report-only changes nothing at all', () => {
    const { findings } = analyse(`x\u{E0041}\u{E0042}`);
    for (const f of findings) expect(effectiveAction(f, policy({ profile: 'report' }))).toBe('keep');
  });

  it('strict acts on things balanced leaves alone', () => {
    const { findings } = analyse('“hello”');
    const quote = findings.find((f) => f.category === 'typographic')!;
    expect(effectiveAction(quote, policy({ profile: 'balanced' }))).toBe('keep');
    expect(effectiveAction(quote, policy({ profile: 'strict' }))).toBe('replace');
  });

  it('strict still never touches a private-use character', () => {
    // Nerd Fonts and Powerline saturate this range; auto-stripping them visibly breaks a prompt.
    const { findings } = analyse(' branch', 'code');
    const pua = findings.find((f) => f.category === 'pua')!;
    expect(effectiveAction(pua, policy({ profile: 'strict' }))).toBe('keep');
  });

  it('a per-code-point override beats a per-category one', () => {
    const { findings } = analyse('a​b');
    const zw = findings.find((f) => f.cp === 0x200b)!;
    expect(
      effectiveAction(zw, policy({
        overrides: { 'zero-width': 'keep' },
        byCodePoint: new Map([[0x200b, 'remove' as const]]),
      })),
    ).toBe('remove');
  });
});

describe('planEdits', () => {
  it('produces non-overlapping edits and never throws in the splicer', () => {
    const { bytes, findings } = analyse('a​b c\u{E0041}\u{E0042}d', 'code');
    const plan = planEdits(findings, DEFAULT_POLICY, 'utf-8');
    expect(plan.skippedOverlaps).toHaveLength(0);
    expect(() => spliceBytes(bytes, plan.edits)).not.toThrow();
  });

  it('drops an overlapping edit rather than corrupting the output', () => {
    const fake: Finding[] = [
      { category: 'zero-width', severity: 'suspicious', cp: 0x200b, byteStart: 0, byteEnd: 6, line: 1, column: 1, runLength: 1, reason: '', action: 'remove' },
      { category: 'zero-width', severity: 'suspicious', cp: 0x200b, byteStart: 3, byteEnd: 9, line: 1, column: 1, runLength: 1, reason: '', action: 'remove' },
    ];
    const plan = planEdits(fake, DEFAULT_POLICY, 'utf-8');
    expect(plan.applied).toHaveLength(1);
    expect(plan.skippedOverlaps).toHaveLength(1);
  });

  it('replaces a no-break space with an ASCII space, byte for byte', () => {
    const { bytes, findings } = analyse('key: value', 'data');
    const plan = planEdits(findings, DEFAULT_POLICY, 'utf-8');
    const out = spliceBytes(bytes, plan.edits);
    expect(new TextDecoder().decode(out)).toBe('key: value');
  });
});

describe('the byte-exactness guarantee is verified, not asserted', () => {
  it('confirms the untouched bytes on a real clean-up', () => {
    const { bytes, findings } = analyse('const a = 1;​\nconst b = 2;\r\n', 'code');
    const plan = planEdits(findings, DEFAULT_POLICY, 'utf-8');
    const out = spliceBytes(bytes, plan.edits);
    expect(verifyUntouchedBytes(bytes, out, plan.edits).ok).toBe(true);
    // CRLF survives untouched — a decode-and-re-encode round trip would have normalised it.
    expect(new TextDecoder().decode(out).endsWith('\r\n')).toBe(true);
  });

  it('catches a splice that changed a byte it should not have', () => {
    const src = enc('abcdef');
    const edits = [{ start: 2, end: 3, replacement: new Uint8Array(0) }];
    const wrong = enc('aXcdf'); // 'b' removed, but 'b'->'X' corruption at index 1
    expect(verifyUntouchedBytes(src, wrong, edits).ok).toBe(false);
  });

  it('catches a deletion that joins two ill-formed fragments into a new character', () => {
    // The failure the obvious checks are blind to. 0xE2 0x82 is a truncated sequence and 0xAC is a
    // stray continuation byte; both are passed through untouched by design. Deleting the well-formed
    // 'x' between them makes the three bytes decode as U+20AC EURO SIGN — a character that was in
    // neither the input nor any finding, produced without altering a single byte.
    const src = new Uint8Array([0xe2, 0x82, 0x78, 0xac]);
    const before = decode(src);
    expect(before.units.map((u) => u.cp)).toEqual([-1, -1, 0x78, -1]);

    const edits = [{ start: 2, end: 3, replacement: new Uint8Array(0) }];
    const out = spliceBytes(src, edits);
    // Every untouched byte is intact, so the naive check passes...
    expect(verifyUntouchedBytes(src, out, edits).ok).toBe(true);
    // ...and the file now says something it did not say before.
    const after = decode(out);
    expect(after.units.map((u) => u.cp)).toEqual([0x20ac]);

    const expected = expectedCodePoints(before.units, edits, () => []);
    expect(verifyDecodedSequence(expected, after.units.map((u) => u.cp)).ok).toBe(false);
  });

  it('passes the decode check on an ordinary clean-up', () => {
    const { bytes, findings } = analyse('hello​ world here', 'data');
    const d = decode(bytes);
    const plan = planEdits(findings, DEFAULT_POLICY, 'utf-8');
    const out = spliceBytes(bytes, plan.edits);
    const expected = expectedCodePoints(d.units, plan.edits, (b) =>
      decode(b).units.map((u) => u.cp),
    );
    expect(verifyDecodedSequence(expected, decode(out).units.map((u) => u.cp)).ok).toBe(true);
  });
});
