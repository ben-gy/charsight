// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  worker: {
    format: 'es',
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'robots.txt', 'sitemap.xml'],
      workbox: {
        // `mjs` is here for pdf.js's 1.2 MB worker and `md`/`pdf`/`txt` for the samples. A tool that
        // claims to work offline and whose only zero-friction entry point 404s when offline is not
        // offline. The cap is raised to 4 MB for the same reason: workbox drops anything larger
        // from the precache manifest SILENTLY, so the default 2 MB would quietly exclude the pdf.js
        // worker and PDFs would fail to open on a plane with no error anyone could act on.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,txt,xml,json,md,pdf}'],
        globIgnores: ['**/*.map'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
      manifest: {
        id: '/',
        name: 'Charsight — see the characters that are in your file but not on your screen',
        short_name: 'Charsight',
        description:
          'Find and decode Unicode tag smuggling, zero-widths, bidi overrides and homoglyphs in text, source and PDFs. Runs entirely in your browser.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#0b0f14',
        background_color: '#0b0f14',
        categories: ['developer', 'utilities', 'security'],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
    }),
  ],
  test: {
    // The whole detection engine is pure functions over bytes and code points, so the suite runs in
    // Node. The one exception is pdf.js, which must be imported through its LEGACY build in tests:
    // the normal ESM build evaluates `new DOMMatrix()` at module top level and jsdom ships no
    // DOMMatrix, so `import 'pdfjs-dist'` throws before a single test runs.
    environment: 'node',
    globals: true,
  },
});
