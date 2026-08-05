// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

/**
 * Compile the Unicode Character Database and the UTS #39 security data into one committed
 * TypeScript module.
 *
 * This is the ONLY script in the repo that touches the network, it is never run by CI, and its
 * output is committed. That is the whole point: the application makes no network request at
 * runtime, so a build step that downloaded a table would quietly make the offline promise depend
 * on unicode.org being reachable.
 *
 *   npm run data          # use the cache if present
 *   npm run data -- --fresh
 *
 * Everything is packed as base-36 delta strings rather than JSON arrays. The decoder lives in
 * src/data/unicode.ts and is unit-tested against this file's own output.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const cache = join(here, '.cache');
const fresh = process.argv.includes('--fresh');

const SOURCES = {
  UnicodeData: 'https://www.unicode.org/Public/UCD/latest/ucd/UnicodeData.txt',
  Blocks: 'https://www.unicode.org/Public/UCD/latest/ucd/Blocks.txt',
  Scripts: 'https://www.unicode.org/Public/UCD/latest/ucd/Scripts.txt',
  ScriptExtensions: 'https://www.unicode.org/Public/UCD/latest/ucd/ScriptExtensions.txt',
  PropertyValueAliases: 'https://www.unicode.org/Public/UCD/latest/ucd/PropertyValueAliases.txt',
  PropList: 'https://www.unicode.org/Public/UCD/latest/ucd/PropList.txt',
  emojiData: 'https://www.unicode.org/Public/UCD/latest/ucd/emoji/emoji-data.txt',
  DerivedCoreProperties: 'https://www.unicode.org/Public/UCD/latest/ucd/DerivedCoreProperties.txt',
  confusables: 'https://www.unicode.org/Public/security/latest/confusables.txt',
  intentional: 'https://www.unicode.org/Public/security/latest/intentional.txt',
  IdentifierStatus: 'https://www.unicode.org/Public/security/latest/IdentifierStatus.txt',
};

async function fetchAll() {
  mkdirSync(cache, { recursive: true });
  const out = {};
  for (const [name, url] of Object.entries(SOURCES)) {
    const file = join(cache, `${name}.txt`);
    if (!fresh && existsSync(file)) {
      out[name] = readFileSync(file, 'utf8');
      continue;
    }
    process.stdout.write(`[ucd] fetching ${name}… `);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
    const text = await res.text();
    writeFileSync(file, text);
    out[name] = text;
    console.log(`${text.length.toLocaleString('en-GB')} B`);
  }
  return out;
}

/* ── packing ────────────────────────────────────────────────────────────────────────────────── */

const b36 = (n) => n.toString(36);

/** Ascending code points as deltas. "0,1,1,f" — first is absolute, the rest are gaps. */
function packCodePoints(cps) {
  let prev = 0;
  return cps
    .map((cp) => {
      const d = cp - prev;
      prev = cp;
      return b36(d);
    })
    .join(',');
}

/** Ascending non-overlapping ranges as "startDelta.length" pairs, length 0 meaning one code point. */
function packRanges(ranges) {
  let prev = 0;
  return ranges
    .map(([s, e]) => {
      const out = `${b36(s - prev)}.${b36(e - s)}`;
      prev = e;
      return out;
    })
    .join(',');
}

/** Ranges carrying a small integer payload: "startDelta.length.payload". */
function packTaggedRanges(ranges) {
  let prev = 0;
  return ranges
    .map(([s, e, v]) => {
      const out = `${b36(s - prev)}.${b36(e - s)}.${b36(v)}`;
      prev = e;
      return out;
    })
    .join(',');
}

/** Merge touching/overlapping ranges that share a payload, so the packed table stays small. */
function coalesce(ranges) {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1 && String(last[2]) === String(r[2])) {
      last[1] = Math.max(last[1], r[1]);
    } else {
      out.push([...r]);
    }
  }
  return out;
}

/* ── parsers ────────────────────────────────────────────────────────────────────────────────── */

function* dataLines(text) {
  for (const raw of text.split('\n')) {
    const line = raw.split('#')[0].trim();
    if (line) yield line;
  }
}

function parseRangeField(field) {
  const [a, b] = field.trim().split('..');
  const s = parseInt(a, 16);
  return [s, b === undefined ? s : parseInt(b, 16)];
}

/** `# DerivedCoreProperties-17.0.0.txt` in the header is the authoritative UCD version. */
function headerVersion(text, stem) {
  const m = new RegExp(`^#\\s*${stem}-([0-9.]+)\\.txt`, 'm').exec(text);
  return m ? m[1] : 'unknown';
}

function headerDate(text) {
  const m = /^#\s*Date:\s*([0-9-]+)/m.exec(text);
  return m ? m[1] : 'unknown';
}

/* ── build ──────────────────────────────────────────────────────────────────────────────────── */

const src = await fetchAll();

// --- names + general category ------------------------------------------------------------------
// UnicodeData.txt expresses large blocks as First/Last pairs whose "name" is a placeholder like
// `<CJK Ideograph, First>`. Those names are algorithmic and are not tabulated here; the general
// category still is, because the range endpoints carry it.
const name = new Map();
const gcRanges = [];
{
  let pendingFirst = null;
  for (const line of dataLines(src.UnicodeData)) {
    const f = line.split(';');
    if (f.length < 15) continue;
    const cp = parseInt(f[0], 16);
    const label = f[1];
    const gc = f[2];
    if (/, First>$/.test(label)) {
      pendingFirst = [cp, gc];
      continue;
    }
    if (/, Last>$/.test(label) && pendingFirst) {
      gcRanges.push([pendingFirst[0], cp, pendingFirst[1]]);
      pendingFirst = null;
      continue;
    }
    gcRanges.push([cp, cp, gc]);
    // `<control>` is a placeholder, not a name. Unicode 1.0 names live in field 10 and are the
    // only human-readable label a control character has ("LINE FEED (LF)"), so use those.
    if (label === '<control>') {
      if (f[10]) name.set(cp, f[10]);
    } else if (!label.startsWith('<')) {
      name.set(cp, label);
    }
  }
}

const GC_LIST = [...new Set(gcRanges.map((r) => r[2]))].sort();
const gcPacked = coalesce(gcRanges.map(([s, e, g]) => [s, e, GC_LIST.indexOf(g)]));

// --- blocks -------------------------------------------------------------------------------------
const blockNames = [];
const blockRanges = [];
for (const line of dataLines(src.Blocks)) {
  const [range, label] = line.split(';');
  if (!label) continue;
  const [s, e] = parseRangeField(range);
  blockRanges.push([s, e, blockNames.push(label.trim()) - 1]);
}

// --- scripts + script extensions ------------------------------------------------------------------
// TR39 resolves confusability against SCRIPT EXTENSIONS, not Script. U+0640 ARABIC TATWEEL has
// Script=Common but scx={Adlm Arab Mand Mani …}; treating it as Common would let it slip through a
// mixed-script check that ought to notice it, and treating it as Arabic would fire on Syriac.
//
// The two files disagree on notation: Scripts.txt writes "Cyrillic", ScriptExtensions.txt writes
// "Cyrl". Both are normalised to the SHORT alias here, mechanically, out of Unicode's own
// PropertyValueAliases.txt — hand-writing that mapping is exactly the kind of transcription that
// goes silently wrong on the scripts nobody tests.
const longToShort = new Map();
const shortToLong = new Map();
for (const line of dataLines(src.PropertyValueAliases)) {
  const f = line.split(';').map((p) => p.trim());
  if (f[0] !== 'sc' || f.length < 3) continue;
  longToShort.set(f[2], f[1]);
  shortToLong.set(f[1], f[2].replace(/_/g, ' '));
}

const scriptNames = ['Zzzz'];
const scriptIdx = (n) => {
  const i = scriptNames.indexOf(n);
  return i >= 0 ? i : scriptNames.push(n) - 1;
};
const scriptRanges = [];
for (const line of dataLines(src.Scripts)) {
  const [range, label] = line.split(';');
  if (!label) continue;
  const long = label.trim();
  const short = longToShort.get(long);
  if (!short) throw new Error(`no short alias for script ${long}`);
  const [s, e] = parseRangeField(range);
  scriptRanges.push([s, e, scriptIdx(short)]);
}

// Script_Extensions sets, as an index into a list of packed set strings.
const scxSets = [];
const scxRanges = [];
for (const line of dataLines(src.ScriptExtensions)) {
  const [range, label] = line.split(';');
  if (!label) continue;
  const [s, e] = parseRangeField(range);
  // The file uses short aliases (Arab, Syrc); Scripts.txt uses long names. Both are kept as-is and
  // reconciled at runtime by the alias table below, because the short alias is what the file gives
  // us and inventing a mapping here would be a silent source of wrong answers.
  const key = label.trim().split(/\s+/).sort().join(' ');
  let i = scxSets.indexOf(key);
  if (i < 0) i = scxSets.push(key) - 1;
  scxRanges.push([s, e, i]);
}

// --- Default_Ignorable_Code_Point ---------------------------------------------------------------
const defaultIgnorable = [];
for (const line of dataLines(src.DerivedCoreProperties)) {
  const [range, prop] = line.split(';');
  if (!prop || prop.trim() !== 'Default_Ignorable_Code_Point') continue;
  defaultIgnorable.push(parseRangeField(range));
}

// --- Extended_Pictographic ------------------------------------------------------------------------
// This is what makes the emoji false-positive rules possible. "ZWJ flanked by Extended_Pictographic
// is legitimate" covers all 1,620 RGI emoji ZWJ sequences with one predicate and 80-odd ranges,
// instead of shipping the sequence list itself; likewise "a single U+FE0F on an Extended_Pictographic
// base is a presentation selector, not a smuggled byte".
const extPict = [];
for (const line of dataLines(src.emojiData)) {
  const [range, prop] = line.split(';');
  if (!prop || prop.trim() !== 'Extended_Pictographic') continue;
  extPict.push(parseRangeField(range));
}

// --- Deprecated -----------------------------------------------------------------------------------
const deprecated = [];
for (const line of dataLines(src.PropList)) {
  const [range, prop] = line.split(';');
  if (!prop || prop.trim() !== 'Deprecated') continue;
  deprecated.push(parseRangeField(range));
}

// --- Noncharacter_Code_Point ----------------------------------------------------------------------
const noncharacter = [];
for (const line of dataLines(src.PropList)) {
  const [range, prop] = line.split(';');
  if (!prop || prop.trim() !== 'Noncharacter_Code_Point') continue;
  noncharacter.push(parseRangeField(range));
}

// --- Prepended_Concatenation_Mark -----------------------------------------------------------------
// Unicode REQUIRES these to be visible, which is why they are subtracted from Default_Ignorable.
// They are format characters that are not hidden text, and removing them corrupts Arabic.
const prepended = [];
for (const line of dataLines(src.PropList)) {
  const [range, prop] = line.split(';');
  if (!prop || prop.trim() !== 'Prepended_Concatenation_Mark') continue;
  prepended.push(parseRangeField(range));
}

// --- TR39 Identifier_Status = Allowed -----------------------------------------------------------
const idAllowed = [];
for (const line of dataLines(src.IdentifierStatus)) {
  const [range, status] = line.split(';');
  if (!status || status.trim() !== 'Allowed') continue;
  idAllowed.push(parseRangeField(range));
}

// --- confusables ---------------------------------------------------------------------------------
// The mapping is source -> prototype ("skeleton"). Multi-code-point sources exist (e.g. "rn" -> "m"
// style entries) but charsight reports per code point, so only single-code-point sources are kept
// and the count of what was dropped is printed rather than hidden.
const confusable = new Map();
let multiSourceDropped = 0;
for (const line of dataLines(src.confusables)) {
  const parts = line.split(';').map((p) => p.trim());
  if (parts.length < 2) continue;
  const sourceCps = parts[0].split(/\s+/).map((h) => parseInt(h, 16));
  const targetCps = parts[1].split(/\s+/).map((h) => parseInt(h, 16));
  if (sourceCps.some(Number.isNaN) || targetCps.some(Number.isNaN)) continue;
  if (sourceCps.length !== 1) {
    multiSourceDropped++;
    continue;
  }
  confusable.set(sourceCps[0], String.fromCodePoint(...targetCps));
}

// --- intentional (UTS #39 Table 1: deliberate, cross-script lookalikes) ---------------------------
const intentional = new Set();
for (const line of dataLines(src.intentional)) {
  const parts = line.split(';').map((p) => p.trim());
  if (parts.length < 2) continue;
  const a = parseInt(parts[0].split(/\s+/)[0], 16);
  const b = parseInt(parts[1].split(/\s+/)[0], 16);
  if (!Number.isNaN(a)) intentional.add(a);
  if (!Number.isNaN(b)) intentional.add(b);
}

/* ── which names do we actually ship? ───────────────────────────────────────────────────────────
   Not all 40,000. A name is shipped when charsight could plausibly print it:
     · anything it can flag           — Cc, Cf, Zs, Zl, Zp, Co, Mn variation selectors
     · every confusable source and every skeleton target
     · every code point named in the detector catalogue (passed in below)
   Everything else is reported by code point and block, which is all the UI needs. */
const NEEDED_GC = new Set(['Cc', 'Cf', 'Zs', 'Zl', 'Zp', 'Co', 'Cs', 'Cn']);
const wanted = new Set();
for (const [s, e, gc] of gcRanges) {
  if (!NEEDED_GC.has(gc)) continue;
  // Co/Cs/Cn ranges are enormous and unnamed; they are handled by range, not by name.
  if (e - s > 64) continue;
  for (let cp = s; cp <= e; cp++) wanted.add(cp);
}
for (const cp of confusable.keys()) wanted.add(cp);
for (const t of confusable.values()) for (const ch of t) wanted.add(ch.codePointAt(0));
for (const cp of intentional) wanted.add(cp);
/**
 * Everything in charsight's detector catalogue, by hand.
 *
 * The general-category sweep above catches Cc, Cf, Zs, Zl and Zp, which is most of it — but several
 * of the most important characters in this tool are Mn, Lo or So and would otherwise ship with no
 * name at all. A tool whose pitch is "it tells you what that character is" printing a bare
 * `U+FE0F` is a silent failure, so the list is explicit and `tests/visible.test.ts` asserts that
 * every catalogue code point resolves to a name.
 */
const CATALOGUE_RANGES = [
  [0xe0000, 0xe00ff], // Tags block
  [0xfe00, 0xfe0f], // Variation selectors 1-16 (Mn)
  [0xe0100, 0xe01ef], // Variation selectors 17-256 (Mn)
  [0x180b, 0x180f], // Mongolian free variation selectors + vowel separator
  [0x2000, 0x200f], // spaces, zero-widths, implicit bidi marks
  [0x2028, 0x202f], // separators, bidi embeddings and overrides, narrow no-break space
  [0x2060, 0x2064], // word joiner and the invisible operators
  [0x2066, 0x206f], // isolates and the deprecated format characters
  [0x115f, 0x1160], // Hangul jamo fillers (Lo)
  [0x17b4, 0x17b5], // Khmer inherent vowels (Mn)
  [0x2010, 0x2014], // hyphens and dashes
  [0x2018, 0x201e], // curly quotes
  [0xfff9, 0xfffb], // interlinear annotation
  [0x0600, 0x0605], // prepended concatenation marks
];
const CATALOGUE_POINTS = [
  0x00a0, 0x00ad, 0x00b4, 0x02bc, 0x034f, 0x061c, 0x1680, 0x2026, 0x2032, 0x2033, 0x205f, 0x2800,
  0x3000, 0x3164, 0xfeff, 0xffa0,
];
for (const [s, e] of CATALOGUE_RANGES) for (let cp = s; cp <= e; cp++) wanted.add(cp);
for (const cp of CATALOGUE_POINTS) wanted.add(cp);

const namedCps = [...wanted].filter((cp) => name.has(cp)).sort((a, b) => a - b);

/* ── emit ───────────────────────────────────────────────────────────────────────────────────── */

const ucdVersion = headerVersion(src.DerivedCoreProperties, 'DerivedCoreProperties');
const confusablesDate = headerDate(src.confusables);

const esc = (s) => JSON.stringify(s);

/**
 * A real newline, named so it cannot be confused with an escaped one.
 *
 * Writing `join('\\n')` inside this template-literal-heavy file joins on a literal backslash-n,
 * which `JSON.stringify` then escapes again — so every string table ships intact and every
 * `.split('\n')` in the decoder silently returns a one-element array. Which is to say: the name
 * lookup and the whole confusables map return nothing, and the tool reports a clean file. That was
 * the bug; the constant is the fix.
 */
const NL = '\n';

const confKeys = [...confusable.keys()].sort((a, b) => a - b);

const body = `// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.
//
// GENERATED FILE — do not edit. Run \`npm run data\` to regenerate.
//
// Derived from the Unicode Character Database and the UTS #39 security data, which are
// Copyright (C) 1991-2025 Unicode, Inc. and distributed under the Unicode licence. See
// THIRD-PARTY-NOTICES.md for the licence text. The facts recorded here belong to Unicode;
// only the packing is ours.
//
// UCD version: ${ucdVersion}
// confusables.txt dated: ${confusablesDate}
/* eslint-disable */

export const UCD_VERSION = ${esc(ucdVersion)};
export const CONFUSABLES_DATE = ${esc(confusablesDate)};

/** Character names, for the code points charsight can print. Delta-packed, base 36. */
export const NAME_CPS = ${esc(packCodePoints(namedCps))};
export const NAME_TEXT = ${esc(namedCps.map((cp) => name.get(cp)).join(NL))};

/** General category, as tagged ranges into GC_NAMES. */
export const GC_NAMES = ${esc(GC_LIST.join(' '))};
export const GC_RANGES = ${esc(packTaggedRanges(gcPacked))};

/** Blocks, as tagged ranges into BLOCK_NAMES. */
export const BLOCK_NAMES = ${esc(blockNames.join(NL))};
export const BLOCK_RANGES = ${esc(packTaggedRanges(coalesce(blockRanges)))};

/** Script, as tagged ranges into SCRIPT_NAMES (short aliases). Index 0 is Zzzz / Unknown. */
export const SCRIPT_NAMES = ${esc(scriptNames.join(' '))};
export const SCRIPT_RANGES = ${esc(packTaggedRanges(coalesce(scriptRanges)))};

/** Short alias -> human-readable script name, for the UI. */
export const SCRIPT_LONG = ${esc([...shortToLong].map(([s, l]) => `${s}=${l}`).join(NL))};

/** Script_Extensions, as tagged ranges into SCX_SETS (space-separated short aliases). */
export const SCX_SETS = ${esc(scxSets.join('|'))};
export const SCX_RANGES = ${esc(packTaggedRanges(coalesce(scxRanges)))};

/** Default_Ignorable_Code_Point. */
export const DEFAULT_IGNORABLE = ${esc(packRanges(coalesce(defaultIgnorable.map(([s, e]) => [s, e, 0])).map(([s, e]) => [s, e])))};

/** Extended_Pictographic — the emoji predicate the ZWJ and VS16 allowlists rest on. */
export const EXT_PICTOGRAPHIC = ${esc(packRanges(coalesce(extPict.map(([s, e]) => [s, e, 0])).map(([s, e]) => [s, e])))};

/** Deprecated=Yes. */
export const DEPRECATED = ${esc(packRanges(coalesce(deprecated.map(([s, e]) => [s, e, 0])).map(([s, e]) => [s, e])))};

/** Noncharacter_Code_Point — permanently unassigned, never valid for interchange. */
export const NONCHARACTER = ${esc(packRanges(coalesce(noncharacter.map(([s, e]) => [s, e, 0])).map(([s, e]) => [s, e])))};

/** Prepended_Concatenation_Mark — format characters Unicode requires to be VISIBLE. Never remove. */
export const PREPENDED_MARK = ${esc(packRanges(coalesce(prepended.map(([s, e]) => [s, e, 0])).map(([s, e]) => [s, e])))};

/** UTS #39 Identifier_Status = Allowed. Everything outside this is Restricted. */
export const ID_ALLOWED = ${esc(packRanges(coalesce(idAllowed.map(([s, e]) => [s, e, 0])).map(([s, e]) => [s, e])))};

/** confusables.txt, single-code-point sources only, mapped to their skeleton. */
export const CONFUSABLE_CPS = ${esc(packCodePoints(confKeys))};
export const CONFUSABLE_TARGETS = ${esc(confKeys.map((cp) => confusable.get(cp)).join(NL))};

/** intentional.txt — code points Unicode records as DELIBERATE cross-script lookalikes. */
export const INTENTIONAL_CPS = ${esc(packCodePoints([...intentional].sort((a, b) => a - b)))};
`;

mkdirSync(join(root, 'src', 'data'), { recursive: true });
writeFileSync(join(root, 'src', 'data', 'unicode.generated.ts'), body);

console.log(
  [
    `[ucd] UCD ${ucdVersion}, confusables dated ${confusablesDate}`,
    `[ucd] names: ${namedCps.length.toLocaleString('en-GB')} code points`,
    `[ucd] confusables: ${confKeys.length.toLocaleString('en-GB')} single-code-point sources ` +
      `(${multiSourceDropped.toLocaleString('en-GB')} multi-code-point sources not applicable)`,
    `[ucd] intentional: ${intentional.size} code points`,
    `[ucd] scripts: ${coalesce(scriptRanges).length} ranges, scx: ${coalesce(scxRanges).length} ranges`,
    `[ucd] wrote src/data/unicode.generated.ts — ${body.length.toLocaleString('en-GB')} B`,
  ].join('\n'),
);
