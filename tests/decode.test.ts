// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

import { describe, expect, it } from 'vitest';
import { decode, encodeCodePoint, encodeString, sniffEncoding } from '../src/core/decode';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('sniffEncoding', () => {
  it('reads a UTF-8 BOM', () => {
    expect(sniffEncoding(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toEqual({
      encoding: 'utf-8',
      bomLength: 3,
    });
  });

  it('reads UTF-16 BOMs in both byte orders', () => {
    expect(sniffEncoding(new Uint8Array([0xff, 0xfe, 0x61, 0x00])).encoding).toBe('utf-16le');
    expect(sniffEncoding(new Uint8Array([0xfe, 0xff, 0x00, 0x61])).encoding).toBe('utf-16be');
  });

  it('does not mistake a UTF-32LE BOM for UTF-16LE', () => {
    // FF FE is a prefix of FF FE 00 00. Claiming UTF-16 here would decode the file as garbage and
    // then report it clean, which is the worst outcome available.
    expect(sniffEncoding(new Uint8Array([0xff, 0xfe, 0x00, 0x00])).encoding).toBe('utf-8');
  });

  it('defaults to UTF-8 with no BOM', () => {
    expect(sniffEncoding(enc('hello'))).toEqual({ encoding: 'utf-8', bomLength: 0 });
  });
});

describe('decode — byte spans', () => {
  it('gives each code point its exact byte offset and length', () => {
    const r = decode(enc('a€𝐀b'));
    expect(r.units.map((u) => [u.cp, u.offset, u.length])).toEqual([
      [0x61, 0, 1],
      [0x20ac, 1, 3],
      [0x1d400, 4, 4],
      [0x62, 8, 1],
    ]);
  });

  it('counts columns in code points, not UTF-16 units', () => {
    // "𝐀" is two UTF-16 units. A column derived from a string index would put the 'x' at 3.
    const r = decode(enc('𝐀x'));
    expect(r.units[1]!.column).toBe(2);
  });

  it('does not count the BOM as a unit', () => {
    const r = decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]));
    expect(r.bomLength).toBe(3);
    expect(r.units).toHaveLength(1);
    expect(r.units[0]).toMatchObject({ cp: 0x61, offset: 3, column: 1 });
  });
});

describe('decode — line and column', () => {
  it('numbers lines from 1 and resets the column', () => {
    const r = decode(enc('ab\ncd'));
    expect(r.units.map((u) => `${u.line}:${u.column}`)).toEqual([
      '1:1',
      '1:2',
      '1:3',
      '2:1',
      '2:2',
    ]);
  });

  it('treats CRLF as one line ending', () => {
    const r = decode(enc('a\r\nb'));
    // a=1:1, CR=1:2, LF stays on line 1, b starts line 2.
    expect(r.units[3]).toMatchObject({ cp: 0x62, line: 2, column: 1 });
  });

  it('treats a lone CR as a line ending', () => {
    const r = decode(enc('a\rb'));
    expect(r.units[2]).toMatchObject({ cp: 0x62, line: 2 });
  });
});

describe('decode — invalid UTF-8', () => {
  it('reports an invalid byte rather than substituting U+FFFD into the data', () => {
    // 0x92 is a lone continuation byte: a real Windows-1252 curly quote read as UTF-8.
    const r = decode(new Uint8Array([0x61, 0x92, 0x62]));
    expect(r.invalidBytes).toBe(1);
    expect(r.units.map((u) => u.cp)).toEqual([0x61, -1, 0x62]);
    expect(r.units[1]).toMatchObject({ offset: 1, length: 1 });
  });

  it('rejects an overlong encoding', () => {
    // C0 AF is an overlong '/', a classic path-traversal trick. It must not decode to '/'.
    const r = decode(new Uint8Array([0xc0, 0xaf]));
    expect(r.units.every((u) => u.cp !== 0x2f)).toBe(true);
    expect(r.invalidBytes).toBe(2);
  });

  it('rejects a surrogate encoded as UTF-8', () => {
    // ED A0 80 is U+D800 in CESU-8 / WTF-8. It is not a character.
    const r = decode(new Uint8Array([0xed, 0xa0, 0x80]));
    expect(r.units.every((u) => u.cp === -1)).toBe(true);
  });

  it('rejects anything above U+10FFFF', () => {
    const r = decode(new Uint8Array([0xf5, 0x80, 0x80, 0x80]));
    expect(r.units.every((u) => u.cp === -1)).toBe(true);
  });

  it('reports a truncated sequence at the end of the buffer', () => {
    const r = decode(new Uint8Array([0x61, 0xe2, 0x82]));
    expect(r.units.map((u) => u.cp)).toEqual([0x61, -1, -1]);
  });
});

describe('decode — UTF-16', () => {
  it('decodes little-endian with a surrogate pair', () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0x61, 0x00, 0x00, 0xd8, 0x00, 0xdc]);
    const r = decode(bytes);
    expect(r.encoding).toBe('utf-16le');
    expect(r.units.map((u) => [u.cp, u.offset, u.length])).toEqual([
      [0x61, 2, 2],
      [0x10000, 4, 4],
    ]);
  });

  it('reports an unpaired surrogate rather than decoding it', () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0x00, 0xd8, 0x61, 0x00]);
    const r = decode(bytes);
    expect(r.units[0]!.cp).toBe(-1);
    expect(r.units[1]!.cp).toBe(0x61);
  });

  it('decodes big-endian', () => {
    const r = decode(new Uint8Array([0xfe, 0xff, 0x00, 0x61]));
    expect(r.encoding).toBe('utf-16be');
    expect(r.units[0]!.cp).toBe(0x61);
  });
});

describe('encodeCodePoint / encodeString', () => {
  it('round-trips through UTF-8 for every plane', () => {
    for (const cp of [0x24, 0xa3, 0x20ac, 0x10348, 0x10ffff, 0xe0041]) {
      const bytes = encodeCodePoint(cp, 'utf-8');
      expect(decode(bytes).units[0]!.cp).toBe(cp);
    }
  });

  it('matches TextEncoder for ordinary text', () => {
    const s = 'héllo — 世界 🎈';
    expect(Array.from(encodeString(s, 'utf-8'))).toEqual(Array.from(enc(s)));
  });

  it('encodes UTF-16 in both byte orders', () => {
    expect(Array.from(encodeCodePoint(0x61, 'utf-16le'))).toEqual([0x61, 0x00]);
    expect(Array.from(encodeCodePoint(0x61, 'utf-16be'))).toEqual([0x00, 0x61]);
    expect(Array.from(encodeCodePoint(0x10000, 'utf-16le'))).toEqual([0x00, 0xd8, 0x00, 0xdc]);
  });
});
