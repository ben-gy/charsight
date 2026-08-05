// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

/**
 * Lookalike characters — the other half of Trojan Source (CVE-2021-42694).
 *
 * Everything else in charsight is about characters you cannot see. These you can see perfectly
 * well; the problem is that you see the wrong thing. `раypal` and `paypal` are different byte
 * sequences that render identically, and no amount of looking will tell you which is which.
 *
 * THE FALSE-POSITIVE PROBLEM IS THE WHOLE PROBLEM. Any genuine Russian, Ukrainian, Serbian,
 * Bulgarian, Greek, Armenian or Georgian document is wall-to-wall "confusables" against Latin. A
 * document-wide confusable scan on a Russian article reports every word and is worthless. So the
 * check is scoped to a single TOKEN — a word, an identifier, a domain name — and a token is only
 * interesting when:
 *
 *   · it MIXES scripts internally, in a combination that is not one of the ones real languages use
 *     (Japanese mixes Han, Hiragana, Katakana and Latin in one token constantly; Korean mixes
 *     Hangul and Han; UTS #39's Highly Restrictive profile allows both), or
 *   · it is written entirely in a non-Latin script, in a document that is otherwise Latin, and its
 *     UTS #39 skeleton is pure ASCII — which is the fully-substituted lookalike.
 *
 * Neither case is a verdict. Both are reported with the offending characters named and the ASCII
 * they resemble spelled out, and the user decides.
 */

import {
  asciiLookalike,
  confusableTarget,
  generalCategory,
  isIntentionallyConfusable,
  resolvedScriptSet,
  scriptDisplayName,
  scriptOf,
  skeleton,
} from '../data/unicode';
import type { Unit } from '../core/decode';
import type { Finding } from './types';

/**
 * Script combinations real languages use inside one token. From UTS #39's Highly Restrictive
 * profile: Japanese, Chinese and Korean all legitimately mix, and flagging them makes the tool
 * useless on CJK text.
 */
const ALLOWED_MIXES: ReadonlySet<string>[] = [
  new Set(['Latn', 'Hani', 'Hira', 'Kana']),
  new Set(['Latn', 'Hani', 'Bopo']),
  new Set(['Latn', 'Hani', 'Hang']),
];

function isAllowedMix(scripts: ReadonlySet<string>): boolean {
  return ALLOWED_MIXES.some((allowed) => {
    for (const s of scripts) if (!allowed.has(s)) return false;
    return true;
  });
}

/** Characters that hold a token together: letters, marks, digits, and the identifier/domain glue. */
function isTokenChar(cp: number): boolean {
  if (cp === 0x5f || cp === 0x2d || cp === 0x2e) return true; // _ - .
  const gc = generalCategory(cp);
  return gc.startsWith('L') || gc.startsWith('M') || gc.startsWith('N');
}

export interface Token {
  text: string;
  /** Index of the first unit. */
  from: number;
  /** Index of the last unit, inclusive. */
  to: number;
}

export function tokenise(units: readonly Unit[]): Token[] {
  const out: Token[] = [];
  let start = -1;
  let text = '';
  for (let i = 0; i <= units.length; i++) {
    const u = i < units.length ? units[i] : undefined;
    const ok = u !== undefined && u.cp >= 0 && isTokenChar(u.cp);
    if (ok) {
      if (start < 0) {
        start = i;
        text = '';
      }
      text += String.fromCodePoint(u!.cp);
    } else if (start >= 0) {
      out.push({ text, from: start, to: i - 1 });
      start = -1;
    }
  }
  return out;
}

/** Is this token worth looking at? One-character tokens and pure ASCII are never interesting. */
function worthChecking(text: string): boolean {
  if (text.length < 2) return false;
  for (const ch of text) if (ch.codePointAt(0)! > 0x7f) return true;
  return false;
}

function isAsciiOnly(s: string): boolean {
  for (const ch of s) if (ch.codePointAt(0)! > 0x7f) return false;
  return true;
}

export function scanHomoglyphs(
  units: readonly Unit[],
  dominant: ReadonlySet<string>,
): Finding[] {
  const out: Finding[] = [];
  const latinDoc = dominant.has('Latn') || dominant.size === 0;

  for (const tok of tokenise(units)) {
    if (!worthChecking(tok.text)) continue;

    const scripts = new Set<string>();
    for (const ch of tok.text) {
      const sc = scriptOf(ch.codePointAt(0)!);
      if (sc !== 'Zyyy' && sc !== 'Zinh' && sc !== 'Zzzz') scripts.add(sc);
    }

    const first = units[tok.from]!;
    const last = units[tok.to]!;
    const byteStart = first.offset;
    const byteEnd = last.offset + last.length;

    // Case 1 — the token mixes scripts internally.
    if (scripts.size > 1 && !isAllowedMix(scripts) && resolvedScriptSet(tok.text) === null) {
      const counts = new Map<string, number>();
      for (const ch of tok.text) {
        const sc = scriptOf(ch.codePointAt(0)!);
        if (sc !== 'Zyyy' && sc !== 'Zinh' && sc !== 'Zzzz') {
          counts.set(sc, (counts.get(sc) ?? 0) + 1);
        }
      }
      const ranked = [...counts].sort((a, b) => b[1] - a[1]);
      const minority = ranked.slice(1).map(([sc]) => sc);
      const odd: string[] = [];
      for (const ch of tok.text) {
        const cp = ch.codePointAt(0)!;
        if (!minority.includes(scriptOf(cp))) continue;
        const target = confusableTarget(cp);
        odd.push(
          target && target !== ch
            ? `${ch} (U+${cp.toString(16).toUpperCase().padStart(4, '0')}, ${scriptDisplayName(scriptOf(cp))}) looks like ${target}`
            : `${ch} (U+${cp.toString(16).toUpperCase().padStart(4, '0')}, ${scriptDisplayName(scriptOf(cp))})`,
        );
      }
      const deliberate = [...tok.text].some((ch) => isIntentionallyConfusable(ch.codePointAt(0)!));
      out.push({
        category: 'homoglyph',
        severity: 'suspicious',
        cp: -1,
        byteStart,
        byteEnd,
        line: first.line,
        column: first.column,
        runLength: tok.to - tok.from + 1,
        reason:
          `"${tok.text}" mixes ${ranked.map(([sc]) => scriptDisplayName(sc)).join(' and ')} inside one word. ` +
          (odd.length ? `${odd.join('; ')}. ` : '') +
          (deliberate
            ? 'Unicode records at least one of these characters as a deliberate lookalike for another.'
            : 'It reads as one script and is not.'),
        decoded: asciiLookalike(tok.text),
        action: 'keep',
      });
      continue;
    }

    // Case 2 — the token is wholly non-Latin, in a Latin document, and reduces to plain ASCII.
    if (latinDoc && scripts.size === 1 && !scripts.has('Latn')) {
      // The TRUE skeleton decides whether this is a lookalike at all; the ASCII fold is what gets
      // shown, because TR39 maps m to rn and "apple.corn" reads as a bug rather than as a warning.
      const sk = skeleton(tok.text);
      const shown = asciiLookalike(tok.text);
      if (isAsciiOnly(sk) && isAsciiOnly(shown) && shown.length >= 3 && /[a-z]/i.test(shown)) {
        const sc = [...scripts][0]!;
        out.push({
          category: 'homoglyph',
          severity: 'suspicious',
          cp: -1,
          byteStart,
          byteEnd,
          line: first.line,
          column: first.column,
          runLength: tok.to - tok.from + 1,
          reason: `"${tok.text}" is written entirely in ${scriptDisplayName(sc)} in an otherwise Latin document, and every character has a Latin lookalike. To a reader it is "${shown}"; to a computer it is a completely different string.`,
          decoded: shown,
          action: 'keep',
        });
      }
    }
  }
  return out;
}
