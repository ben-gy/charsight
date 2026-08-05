// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

/**
 * Finding invisible text in a PDF, from the operator list.
 *
 * WHY NOT `getTextContent()`. Because it deletes exactly what this tool is looking for. pdf.js's
 * text-content builder skips every character matching `/^(\s)|(\p{Mn})|(\p{Cf})$/u` — which is
 * every zero-width, every bidi control and isolate, and the whole Plane-14 tag block used for
 * smuggling — and it flattens NBSP and narrow NBSP to an ASCII space. `disableNormalization: true`
 * does not help: it gates a second, independent NFKC pass, not this one. A detector built on
 * `getTextContent` reports every poisoned PDF as clean.
 *
 * So the text is rebuilt from the operator list's `showText` glyph arrays, where each glyph carries
 * a resolved `.unicode` string. Verified in the research pass to round-trip U+00A0, U+202F, U+200B,
 * U+FEFF, U+2069 and a Plane-14 tag character exactly.
 *
 * Everything in this file is a pure function over a `{fnArray, argsArray}` pair and an OPS lookup,
 * so the whole classifier is unit-testable without loading pdf.js at all.
 */

export interface OpsLookup {
  setTextRenderingMode: number;
  showText: number;
  setFillRGBColor: number;
  setFillTransparent: number;
  setGState: number;
  save: number;
  restore: number;
  paintImageXObject: number;
  paintInlineImageXObject: number;
  paintJpegXObject?: number;
}

export type HiddenReason =
  | 'render-mode-invisible'
  | 'render-mode-clip-only'
  | 'fill-alpha-zero'
  | 'fill-transparent'
  | 'fill-white'
  | 'fill-near-white';

export interface PdfRun {
  /** 1-based page number. */
  page: number;
  /** Index into the operator list, so a finding can be pointed at. */
  opIndex: number;
  /** PDF text rendering mode (Tr). 3 = invisible, 7 = add to clip path only. */
  mode: number;
  fillHex: string;
  fillAlpha: number;
  glyphCount: number;
  /** The recovered string. Empty when `recoverable` is false. */
  text: string;
  /** False when the font gives no usable ToUnicode map — see `unrecoverableReason`. */
  recoverable: boolean;
  unrecoverableReason: string;
  reasons: HiddenReason[];
  /** True when this run looks like the invisible text layer of a scanned page. */
  ocrLayer: boolean;
}

interface GState {
  fillHex: string;
  fillAlpha: number;
}

/** A glyph as pdf.js serialises it across the worker boundary. */
interface Glyph {
  unicode?: string;
  isInFont?: boolean;
  isSpace?: boolean;
}

const WHITE = '#ffffff';
/** 8-bit, because pdf.js has already quantised the fill to a CSS hex string. */
const NEAR_WHITE_MIN = 242;

function parseHex(hex: string): [number, number, number] | null {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

export function isNearWhite(hex: string): boolean {
  const rgb = parseHex(hex);
  if (!rgb) return false;
  return rgb.every((c) => c >= NEAR_WHITE_MIN);
}

/**
 * Rebuild the string a `showText` operator draws.
 *
 * Two shape traps, both verified against pdfjs-dist 6.2.108:
 *  · the array is heterogeneous — `TJ` kerning adjustments arrive as bare NUMBERS interleaved with
 *    the glyph objects, and joining without a filter splices "undefined" through the result;
 *  · `showSpacedText` never reaches the main thread. The worker rewrites it to `showText`
 *    (`fn = OPS.showText`), so a branch handling it never fires — and a handler that never fires
 *    reads as "no findings" rather than as a bug.
 */
export function glyphsToText(raw: unknown): {
  text: string;
  glyphCount: number;
  recoverable: boolean;
  unrecoverableReason: string;
} {
  if (!Array.isArray(raw)) {
    return { text: '', glyphCount: 0, recoverable: false, unrecoverableReason: 'no glyph array' };
  }
  const glyphs = raw.filter((g): g is Glyph => typeof g === 'object' && g !== null);
  if (glyphs.length === 0) {
    return { text: '', glyphCount: 0, recoverable: false, unrecoverableReason: 'no glyphs' };
  }

  let empty = 0;
  let pua = 0;
  let notInFont = 0;
  let text = '';
  for (const g of glyphs) {
    const u = typeof g.unicode === 'string' ? g.unicode : '';
    if (u === '') empty++;
    else {
      const cp = u.codePointAt(0)!;
      if ((cp >= 0xe000 && cp <= 0xf8ff) || cp >= 0xf0000) pua++;
    }
    if (g.isInFont === false) notInFont++;
    text += u;
  }

  const n = glyphs.length;
  // `.unicode` is only as good as the font's /ToUnicode CMap. A symbolic font, a subset with no
  // ToUnicode, or a Type 3 font gives back Private-Use code points, empty strings or plain
  // nonsense. Printing that as "the smuggled message" would be a confident lie, so the run is
  // reported as present-but-unreadable instead. This is decided per run, so one document can
  // honestly report some payloads and decline others.
  if (empty / n > 0.5) {
    return { text: '', glyphCount: n, recoverable: false, unrecoverableReason: 'font maps no characters to Unicode' };
  }
  if (pua / n > 0.5) {
    return { text: '', glyphCount: n, recoverable: false, unrecoverableReason: 'font maps to the Private Use Area' };
  }
  if (notInFont / n > 0.5) {
    return { text: '', glyphCount: n, recoverable: false, unrecoverableReason: 'glyphs are not present in the embedded font' };
  }
  return { text, glyphCount: n, recoverable: true, unrecoverableReason: '' };
}

/**
 * Walk one page's operator list and return every text run that is drawn but cannot be seen.
 *
 * The graphics state is scoped by `q`/`Q`, so a save/restore stack is not optional: a colour set
 * inside a `q … Q` block would otherwise leak past the `Q` and mislabel every later run on the
 * page.
 */
export function scanOperatorList(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  ops: OpsLookup,
  page: number,
): PdfRun[] {
  const runs: PdfRun[] = [];
  const stack: GState[] = [];
  let gs: GState = { fillHex: '#000000', fillAlpha: 1 };
  let mode = 0;
  let imageOps = 0;
  let totalTextRuns = 0;

  const imageFns = new Set(
    [ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintJpegXObject].filter(
      (v): v is number => typeof v === 'number',
    ),
  );

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]!;
    const args = argsArray[i];

    if (fn === ops.save) {
      stack.push({ ...gs });
      continue;
    }
    if (fn === ops.restore) {
      gs = stack.pop() ?? gs;
      continue;
    }
    if (fn === ops.setTextRenderingMode) {
      const v = Array.isArray(args) ? args[0] : undefined;
      if (typeof v === 'number') mode = v;
      continue;
    }
    if (fn === ops.setFillRGBColor) {
      // pdf.js normalises setFillGray, setFillCMYKColor and setFillColor into this one operator and
      // rewrites the argument to a CSS hex STRING. Code expecting three floats gets undefined and a
      // NaN comparison that is always false — i.e. silently zero findings.
      const v = Array.isArray(args) ? args[0] : undefined;
      if (typeof v === 'string') gs = { ...gs, fillHex: v };
      continue;
    }
    if (fn === ops.setFillTransparent) {
      gs = { ...gs, fillAlpha: 0 };
      continue;
    }
    if (fn === ops.setGState) {
      // Arg shape is an array of [key, value] PAIRS, not an object.
      const list = Array.isArray(args) ? args[0] : undefined;
      if (Array.isArray(list)) {
        for (const pair of list) {
          if (Array.isArray(pair) && pair[0] === 'ca' && typeof pair[1] === 'number') {
            gs = { ...gs, fillAlpha: pair[1] };
          }
        }
      }
      continue;
    }
    if (imageFns.has(fn)) {
      imageOps++;
      continue;
    }
    if (fn !== ops.showText) continue;

    totalTextRuns++;
    const reasons: HiddenReason[] = [];
    if (mode === 3) reasons.push('render-mode-invisible');
    if (mode === 7) reasons.push('render-mode-clip-only');
    if (gs.fillAlpha === 0) reasons.push(mode === 3 || mode === 7 ? 'fill-alpha-zero' : 'fill-alpha-zero');
    if (mode !== 3 && mode !== 7 && gs.fillAlpha > 0) {
      if (gs.fillHex.toLowerCase() === WHITE) reasons.push('fill-white');
      else if (isNearWhite(gs.fillHex)) reasons.push('fill-near-white');
    }
    if (reasons.length === 0) continue;

    const g = glyphsToText(Array.isArray(args) ? args[0] : undefined);
    runs.push({
      page,
      opIndex: i,
      mode,
      fillHex: gs.fillHex,
      fillAlpha: gs.fillAlpha,
      glyphCount: g.glyphCount,
      text: g.text,
      recoverable: g.recoverable,
      unrecoverableReason: g.unrecoverableReason,
      reasons,
      ocrLayer: false,
    });
  }

  markOcrLayer(runs, imageOps, totalTextRuns);
  return runs;
}

/**
 * The single biggest honesty risk in the PDF path.
 *
 * Render mode 3 is the STANDARD, entirely benign way an OCR text layer is drawn: every scanned PDF
 * from Acrobat, OCRmyPDF or ABBYY has 100% of its text at Tr 3, positioned invisibly over a page
 * image. A bare "invisible text detected" verdict fires on every scan a user owns and is wrong
 * every time.
 *
 * The discriminator is deliberately crude and is described to the user as a mechanism, never as a
 * score: a page that paints an image AND draws essentially all of its text invisibly at mode 3 is
 * a scan with an OCR layer. That is stated in the UI, and the run is still listed — it is
 * reclassified, not hidden, because a payload can be smuggled inside an OCR layer too.
 */
export function markOcrLayer(runs: PdfRun[], imageOps: number, totalTextRuns: number): void {
  if (imageOps === 0 || totalTextRuns === 0) return;
  const modeThree = runs.filter((r) => r.mode === 3).length;
  if (modeThree === totalTextRuns && modeThree >= 3) {
    for (const r of runs) if (r.mode === 3) r.ocrLayer = true;
  }
}
