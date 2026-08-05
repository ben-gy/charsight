// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

/**
 * The scan worker.
 *
 * Everything CPU-bound happens here: decoding, classification, the bidi pairing stack and the
 * homoglyph pass. The main thread stays free to render, which matters most on the case that hurts —
 * a dropped repository of a few thousand files.
 *
 * The bytes are COPIED rather than transferred. Transferring would detach the buffer on the main
 * thread, and the main thread is what owns the original bytes for the splice — the whole
 * byte-exactness guarantee depends on it still having them. A copy is the price of that guarantee
 * and it is worth paying.
 */

import { decode } from './core/decode';
import { scanHomoglyphs } from './scan/homoglyph';
import { dominantScripts, scan } from './scan/scan';
import type { FileKind, Finding } from './scan/types';

export interface ScanRequest {
  id: number;
  name: string;
  bytes: Uint8Array;
  fileKind: FileKind;
}

export interface ScanResponse {
  id: number;
  name: string;
  findings: Finding[];
  text: string;
  encoding: string;
  bomLength: number;
  codePoints: number;
  invalidBytes: number;
  scripts: string[];
  error?: string;
}

self.addEventListener('message', (ev: MessageEvent<ScanRequest>) => {
  const req = ev.data;
  try {
    const d = decode(req.bytes);
    const scripts = dominantScripts(d.units);
    const result = scan(d.units, {
      fileKind: req.fileKind,
      dominantScripts: scripts,
      bomLength: d.bomLength,
    });
    const findings = [...result.findings, ...scanHomoglyphs(d.units, scripts)].sort(
      (a, b) => a.byteStart - b.byteStart,
    );

    const res: ScanResponse = {
      id: req.id,
      name: req.name,
      findings,
      text: d.text,
      encoding: d.encoding,
      bomLength: d.bomLength,
      codePoints: result.codePoints,
      invalidBytes: result.invalidBytes,
      scripts: [...scripts],
    };
    (self as unknown as Worker).postMessage(res);
  } catch (err) {
    const res: ScanResponse = {
      id: req.id,
      name: req.name,
      findings: [],
      text: '',
      encoding: 'utf-8',
      bomLength: 0,
      codePoints: 0,
      invalidBytes: 0,
      scripts: [],
      error: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as Worker).postMessage(res);
  }
});
