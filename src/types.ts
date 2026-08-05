// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

import type { Encoding } from './core/decode';
import type { HtmlFinding } from './scan/htmlscan';
import type { PdfRun } from './scan/pdfops';
import type { Finding, ScanContext } from './scan/types';

export type FileRoute = 'text' | 'html' | 'pdf' | 'skipped';

export interface FileResult {
  name: string;
  size: number;
  route: FileRoute;
  encoding?: Encoding;
  /** Why a file was not scanned. Always shown — a silently skipped file reads as a clean one. */
  skipReason?: string;
  findings: Finding[];
  htmlFindings?: HtmlFinding[];
  pdfRuns?: PdfRun[];
  context?: ScanContext;
  codePoints: number;
  /** Pages read, for a PDF. */
  pages?: number;
  /** True when the PDF path decided this document looks like a scan with an OCR text layer. */
  ocrLayer?: boolean;
}

export interface RunResult {
  files: FileResult[];
  /** ISO timestamp, stamped by the caller. */
  at: string;
  /** Files the folder policy declined to read, with the reason. */
  skipped: { name: string; reason: string }[];
}

/** One row of the ledger: a code point, everywhere it appears, and what will happen to it. */
export interface LedgerRow {
  cp: number;
  category: Finding['category'];
  severity: Finding['severity'];
  occurrences: Finding[];
  files: Set<string>;
}
