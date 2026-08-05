// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

/**
 * Reading a PDF with pdf.js.
 *
 * charsight READS PDFs; it does not rewrite them. That is a deliberate limit, not an omission.
 * pdf.js has no writer, and the only technique this fleet has proven — rasterise the page and
 * flatten it — would destroy the whole page's real text layer in order to remove an invisible run,
 * handing back a document that is strictly worse: unsearchable, unselectable, inaccessible. The
 * alternative, recolouring the hidden text or flipping its render mode, leaves the payload in the
 * file and merely makes it harder to notice — which is precisely the class of dishonesty this tool
 * exists to expose. So a PDF produces a report and a CSV, and the interface says so in those words.
 *
 * Four setup details that are each a silent failure if missed:
 *  · the worker must be self-hosted. `GlobalWorkerOptions.workerSrc` defaults to the bare relative
 *    string `./pdf.worker.mjs`, which resolves against the page and 404s in production while
 *    working in dev. `new URL(..., import.meta.url)` makes Vite emit it as a hashed same-origin
 *    asset, so no CDN host ever appears and `worker-src 'self'` is enough.
 *  · there is no `isEvalSupported` option any more. The fleet's other PDF tools are on pdf.js 4 and
 *    pass `isEvalSupported: false` to keep it away from the `Function` constructor under a strict
 *    content policy; that option was removed in v6 and the type no longer accepts it. Carrying the
 *    v4 incantation forward would not have failed loudly — TypeScript caught it, and the option
 *    would otherwise have been silently ignored.
 *  · pdf.js DETACHES the buffer you hand `getDocument`. It is passed a copy, or the artefact step
 *    later finds an empty buffer where the original file used to be.
 *  · `cMapUrl`, `standardFontDataUrl`, `wasmUrl` and `iccUrl` are all left unset. Setting them
 *    would introduce runtime fetches and break the zero-network promise; the cost is that an
 *    ICCBased colour space falls back to its alternate, so near-white detection is approximate —
 *    which the interface says rather than implying exactness.
 */

import * as pdfjs from 'pdfjs-dist';
import { scanOperatorList, type OpsLookup, type PdfRun } from './scan/pdfops';

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

function opsLookup(): OpsLookup {
  const OPS = pdfjs.OPS as unknown as Record<string, number>;
  // Always read the enum by NAME. The numbers drift between major versions — v6 inserted a new
  // member ahead of others — so a hardcoded 38 would quietly classify the wrong operator.
  return {
    setTextRenderingMode: OPS.setTextRenderingMode!,
    showText: OPS.showText!,
    setFillRGBColor: OPS.setFillRGBColor!,
    setFillTransparent: OPS.setFillTransparent!,
    setGState: OPS.setGState!,
    save: OPS.save!,
    restore: OPS.restore!,
    paintImageXObject: OPS.paintImageXObject!,
    paintInlineImageXObject: OPS.paintInlineImageXObject!,
    paintJpegXObject: OPS.paintJpegXObject,
  };
}

export interface PdfScanResult {
  pages: number;
  runs: PdfRun[];
  /** Every recovered string, concatenated, so the code-point scanner can look inside it. */
  hiddenText: string;
  ocrLayer: boolean;
}

export async function scanPdf(
  bytes: Uint8Array,
  onPage?: (page: number, total: number) => void,
): Promise<PdfScanResult> {
  // A copy: pdf.js detaches what it is given.
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);

  const task = pdfjs.getDocument({ data: copy, useSystemFonts: false });
  const doc = await task.promise;

  const ops = opsLookup();
  const runs: PdfRun[] = [];
  const pages = doc.numPages;
  try {
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const list = await page.getOperatorList();
      runs.push(...scanOperatorList(list.fnArray, list.argsArray, ops, p));
      page.cleanup();
      onPage?.(p, pages);
    }
  } finally {
    await task.destroy();
  }

  const hiddenText = runs
    .filter((r) => r.recoverable)
    .map((r) => r.text)
    .join('\n');

  return {
    pages,
    runs,
    hiddenText,
    ocrLayer: runs.length > 0 && runs.every((r) => r.ocrLayer),
  };
}
