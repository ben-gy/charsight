// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

/**
 * The honesty gate, enforced by CI rather than by remembering.
 *
 * The single largest reputational risk this tool has is one stray finding string reading "possible
 * AI text". The rule is in ADDITIONAL-TERMS.md, in CONTRIBUTING.md and in the interface; this test
 * is what makes it true. Exactly one constant is exempt, by name — the paragraph whose whole job is
 * to state the limit out loud.
 */

import { describe, expect, it } from 'vitest';
import * as copy from '../src/copy';
import { CATEGORY_META } from '../src/scan/catalogue';
import { README_TXT } from '../src/core/artefacts';
import { decode } from '../src/core/decode';
import { dominantScripts, scan } from '../src/scan/scan';
import { scanHomoglyphs } from '../src/scan/homoglyph';

/**
 * Words that would turn a report about bytes into a claim about a person.
 *
 * `detector` is on the list because "AI detector" is the framing the whole competitive category
 * uses and the one charsight refuses; the tool's own components are called checks and rules.
 */
const FORBIDDEN =
  /\bA\.?I\b|artificial intelligence|ChatGPT|\bGPT\b|Claude|Gemini|Turnitin|humanis|humaniz|plagiaris|plagiariz|\bdetector\b|written by (?:a|an|the)?\s*(?:machine|model|bot)|machine[- ]generated|likely (?:generated|written)|probability that|pass as human/i;

const ALLOWLISTED_EXPORTS = new Set(['HONESTY']);

function* strings(value: unknown, path: string): Generator<[string, string]> {
  if (typeof value === 'string') {
    yield [path, value];
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) yield* strings(value[i], `${path}[${i}]`);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) yield* strings(v, `${path}.${k}`);
  }
}

describe('the honesty gate', () => {
  it('no user-facing string in src/copy.ts makes a claim about authorship', () => {
    const offenders: string[] = [];
    for (const [name, value] of Object.entries(copy)) {
      if (ALLOWLISTED_EXPORTS.has(name)) continue;
      for (const [path, s] of strings(value, name)) {
        if (FORBIDDEN.test(s)) offenders.push(`${path}: ${s.slice(0, 120)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the allowlisted paragraph exists and does say the thing out loud', () => {
    // If this ever stops matching, the exemption is protecting nothing and should be removed.
    expect(copy.HONESTY).toMatch(/cannot tell you who or what wrote/);
    expect(copy.HONESTY.length).toBeGreaterThan(200);
  });

  it('no category blurb makes a claim about authorship', () => {
    const offenders: string[] = [];
    for (const [, meta] of Object.entries(CATEGORY_META)) {
      for (const [path, s] of strings(meta, meta.id)) {
        if (FORBIDDEN.test(s)) offenders.push(`${path}: ${s.slice(0, 120)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no note shipped with the artefacts makes a claim about authorship', () => {
    // README_TXT carries its own version of the honesty paragraph, which must state the limit
    // without ever naming a culprit.
    expect(README_TXT).toMatch(/does not, and cannot, tell you who or what wrote/);
    expect(FORBIDDEN.test(README_TXT.replace(/does not, and cannot[\s\S]*?produces one\./, ''))).toBe(
      false,
    );
  });

  it('no finding produced by a real scan makes a claim about authorship', () => {
    // The strings most likely to drift are the ones generated per occurrence, so they are checked
    // against real input rather than by reading the source.
    const samples = [
      'Hello\u{E0069}\u{E0067}\u{E006E}\u{E006F}\u{E0072}\u{E0065}',
      '“smart quotes” — an em dash… and a narrow no-break space here',
      'a​b­c　d',
      'const x = "‮evil";',
      'pаypal.com and аррӏе',
      '👨‍👩‍👧 and می‌خواهم',
    ];
    const offenders: string[] = [];
    for (const text of samples) {
      const d = decode(new TextEncoder().encode(text));
      const scripts = dominantScripts(d.units);
      const findings = [
        ...scan(d.units, { fileKind: 'prose', dominantScripts: scripts, bomLength: d.bomLength })
          .findings,
        ...scanHomoglyphs(d.units, scripts),
      ];
      expect(findings.length, text).toBeGreaterThan(0);
      for (const f of findings) {
        if (FORBIDDEN.test(f.reason)) offenders.push(f.reason);
      }
    }
    expect(offenders).toEqual([]);
  });
});
