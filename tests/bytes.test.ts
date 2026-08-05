// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

import { describe, expect, it } from 'vitest';
import { bytesEqual, deletion, spliceBytes } from '../src/core/bytes';
import { decode } from '../src/core/decode';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('spliceBytes', () => {
  it('returns the SAME object when there is nothing to do', () => {
    const src = enc('hello');
    expect(spliceBytes(src, [])).toBe(src);
  });

  it('deletes a span', () => {
    expect(Array.from(spliceBytes(enc('abcdef'), [deletion(2, 4)]))).toEqual(
      Array.from(enc('abef')),
    );
  });

  it('replaces a span with different-length bytes', () => {
    const out = spliceBytes(enc('a b'), [
      { start: 1, end: 3, replacement: enc(' ') },
    ]);
    expect(new TextDecoder().decode(out)).toBe('a b');
  });

  it('applies edits given out of order', () => {
    const out = spliceBytes(enc('abcdef'), [deletion(4, 5), deletion(1, 2)]);
    expect(new TextDecoder().decode(out)).toBe('acdf');
  });

  it('throws rather than corrupting output on overlapping edits', () => {
    expect(() => spliceBytes(enc('abcdef'), [deletion(1, 4), deletion(3, 5)])).toThrow(/overlap/);
  });

  it('throws on an out-of-bounds edit', () => {
    expect(() => spliceBytes(enc('abc'), [deletion(2, 9)])).toThrow(/out of bounds/);
    expect(() => spliceBytes(enc('abc'), [deletion(2, 1)])).toThrow(/out of bounds/);
  });
});

describe('byte-exactness — the guarantee', () => {
  it('leaves an invalid byte alone instead of turning it into U+FFFD', () => {
    // A UTF-8 file with one Windows-1252 byte in it. A decode/re-encode round trip returns three
    // different bytes there; the splice must return the original one.
    const src = new Uint8Array([...enc('caf'), 0xe9, ...enc(' ​ x')]);
    const zw = decode(src).units.find((u) => u.cp === 0x200b)!;
    const out = spliceBytes(src, [deletion(zw.offset, zw.offset + zw.length)]);
    expect(out[3]).toBe(0xe9);
    expect(out).toHaveLength(src.length - 3);
  });

  it('preserves CRLF line endings exactly', () => {
    const src = enc('a\r\n​b\r\n');
    const zw = decode(src).units.find((u) => u.cp === 0x200b)!;
    const out = spliceBytes(src, [deletion(zw.offset, zw.offset + zw.length)]);
    expect(new TextDecoder().decode(out)).toBe('a\r\nb\r\n');
  });

  it('preserves a BOM that was not part of any edit', () => {
    const src = new Uint8Array([0xef, 0xbb, 0xbf, ...enc('a​b')]);
    const zw = decode(src).units.find((u) => u.cp === 0x200b)!;
    const out = spliceBytes(src, [deletion(zw.offset, zw.offset + zw.length)]);
    expect(Array.from(out.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
  });

  it('preserves trailing whitespace', () => {
    const src = enc('a​   \t\n');
    const zw = decode(src).units.find((u) => u.cp === 0x200b)!;
    const out = spliceBytes(src, [deletion(zw.offset, zw.offset + zw.length)]);
    expect(new TextDecoder().decode(out)).toBe('a   \t\n');
  });
});

describe('bytesEqual', () => {
  it('compares by value, not identity', () => {
    expect(bytesEqual(enc('abc'), enc('abc'))).toBe(true);
    expect(bytesEqual(enc('abc'), enc('abd'))).toBe(false);
    expect(bytesEqual(enc('abc'), enc('ab'))).toBe(false);
  });
});
