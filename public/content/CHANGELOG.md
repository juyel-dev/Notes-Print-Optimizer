# Changelog

All notable changes to this project. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) + [Semantic Versioning](https://semver.org/spec/v2.0.0.html/).

## [Unreleased]

### Tests

- **Tests: the WASM binary now has a real byte-exact regression net.** `tests/unit/wasmKernelParity.test.ts` claimed to compare WASM with the JS kernels, but under vitest the binary never loaded (`isWasmLoaded()` was `false`), so it silently compared JS with JS and always passed. New `tests/helpers/loadRealWasm.ts` loads the committed `public/wasm` binary through the production loader and throws if it falls back to JS; the old test now uses it (seeded data instead of `Math.random()`). New `tests/unit/wasmBinaryGoldens.test.ts` hashes the output of every kernel (4 page types x 5 sizes, all `process_page` mode/kernel-size combinations; 460 outputs) against `tests/fixtures/wasm/wasmGoldens.json`. The goldens were generated from the binary as it was before the `opt-level 3` change (#192), and the current binary matches all of them, which is the permanent proof that #192 did not change output. Regenerate only on purpose: `WASM_UPDATE_GOLDENS=1 npx vitest run tests/unit/wasmBinaryGoldens.test.ts`. Known and unchanged: `process_page` / `dilate_mask` trap on images smaller than 3 px (old and new binary alike), so 1x1 is not in the goldens. Comment fix: `unsharpMaskBW` takes an RGBA buffer, not a single-channel one.

### Performance

- **Pixel kernels (WASM) are 1.3-2.4x faster, output byte-identical.** `wasm/Cargo.toml` built with `opt-level = "z"` (smallest size), which switches off loop vectorisation and inlining; now `opt-level = 3`. The binary grows 31.6 KB to 38.6 KB. Measured in Node on 1600x2400 pages (median of 5, three runs): `process_page` dark 1.2-1.6x, light 1.7-2.3x; `unsharp_mask` 1.9-2.1x; HSV/classify 1.0-1.4x. Proof of no quality change: 792 old-vs-new comparisons (committed binary vs new binary) covering every exported kernel, 4 page types (dark, light, noise, flat), 9 sizes from 1x1 to 1600x2400 (odd widths included) and all `process_page` mode/kernel-size combinations gave byte-identical output (floats compared with `Object.is`). Service worker bumped to `v40` so installed apps replace the cached binary. Considered and rejected: a second `+simd128` build with a hand-written SIMD `ink_coverage` (PR #191) gave no measurable gain over `opt-level = 3` (the SIMD path only runs on images under ~200k pixels) and added a second bundle, so it was not adopted.

### Changed

- **Share cards (OG images) now live in this repo.** The cards moved from the separate image repo / CDN into `public/og/` and are served from the app's own origin. No external image repo is needed any more.

### Added

- **Dark Print batch mode: one print-ready PDF per file, plus a ZIP.** With 2+ files uploaded, a collapsed panel "Process each file separately (one PDF per file + ZIP)" sits under the usual buttons. Instead of merging, every file is whitened and arranged on its own with the current settings and layout, one after another (the processing engine is a singleton, so never in parallel), with per-file progress, **Cancel**, per-file download and **Download all (ZIP)**. One damaged file is reported on its own row and does not stop the rest; cancelling keeps what already finished; each file's page cache and blob URLs are released right after it, so memory does not grow with the number of files. The normal merge flow and upload are blocked while a batch runs and unblocked when it ends or the screen is left. Honest limits, also written in the panel: there is no page-by-page review in this mode, so excluded pages, manual white-box fixes and keep-original pins are not applied; automatic page-aware processing is. Output names are `<name>-PrintReady.pdf`, de-duplicated. Nothing is uploaded. `lib/batch/batchRunner.ts` (injectable services), `components/batch/BatchProcessPanel.tsx`, wired into `WorkflowView` Phase 1. 23 unit tests, 13 mutation-checked breakages all caught, plus a Playwright smoke test (`tests/smoke/dark-print-batch.spec.ts`) that runs two real PDFs through the real engine in CI.

- **Printing double-sided without a duplex printer.** Under the download button in **Dark Notes -> Print** and **N-up**, a collapsed "Printer without double-sided printing?" panel splits the print PDF into **1. Front sides** (sheets 1,3,5...) and **2. Back sides** (2,4,6..., reversed, which is right for most printers), plus a *normal order* link for printers that stack pages face-up. With an odd sheet count one blank page (sized like the last sheet) is added to the back-sides file so both passes stay the same length and in step (5 sheets: front 1,3,5 / back BLANK,4,2). Pages are copied, not re-rendered, so quality, size and rotation are untouched; nothing leaves the device. Hidden for a single sheet. `lib/print/duplexSplit.ts` (planner + pdf-lib), `components/print/DuplexPrintHelper.tsx`. 24 tests (planner invariants for 0-40 pages, real pdf-lib splits, UI), 9 mutation-checked breakages all caught. Not verified: how a specific physical printer stacks and reloads paper, hence the try-2-sheets-first advice and the normal-order fallback.

- **Your print settings are remembered between visits.** Preset and tuning, paper size, grid, orientation, margins, page-number and border options are kept in this browser (`localStorage` key `npo.settings.v1`) and restored on the next visit, so a student who always prints A4 2x3 with extra left margin for the hole punch no longer re-picks it every time. Restore happens once, only while nothing is uploaded yet; a bar tells you what was applied ("Using your saved settings: Dark Slide preset, A4, 2x3") with **Reset to defaults**. Never saved because they belong to one document: banner crop, header title, excluded / keep-original pages, white-box regions, files. Everything read back is validated field by field (a bad value falls back to the default for that field; wrong version / corrupt JSON = ignored; blocked storage = silently skipped). Saves are debounced and flushed on `pagehide` (a killed mobile tab keeps them) but a flush never re-creates settings you cleared. Setting back to defaults removes the entry. **Behavior change:** "Start over" now keeps your processing toggles and layout choices (it already kept the master parameters) instead of resetting layout to 2x2/A4. **Menu -> Clear Cache** now also forgets the saved settings (the menu says "Remove stored data"; the theme preference is left alone). Privacy policy updated. 40 new tests, 11 mutation-checked breakages all caught.

- **Android: share a PDF straight into Print Optimizer (Web Share Target).** In WhatsApp / Files / Drive, **Share -> Print Optimizer** now opens Dark Print with the PDF already added; no save-then-upload. `app/manifest.ts` declares `share_target` (POST, multipart, `files`: PDF); a static host cannot answer that POST, so `public/sw.js` does: it validates (PDF only, max 10 files, 150 MB each), parks the file(s) in an unversioned `npo-share` cache and 303-redirects to `/tools/dark-print/?shared=N`. `lib/services/SharedFileService.ts` + `useSharedFileIntake` (mounted in `PersistentShell`) take the files out once, delete them, strip the flag from the URL and feed the normal upload flow; non-PDF shares and failures show a clear message instead of a dead page. Privacy: shares are one-shot, expire after 30 minutes, a newer share replaces an older one, and nothing leaves the device; `PRIVACY_POLICY.md` updated because the SW used to claim it never handled non-GET requests or documents. The SW still ignores every other non-GET request (feedback POST is untouched; only the exact share path is handled). Tests (19): the real `sw.js` runs in a vm sandbox against a real multipart `Request`, plus a React hook test; mutation-checked. Not verifiable without an installed Android PWA: Chrome showing the app in the share sheet. Chrome refreshes an installed app's manifest on its own schedule, so existing installs may need up to a day or a reinstall.

- **Organize Pages** (`organize-pages`) — a new tool built around a "light table": every page is a paper sheet you can select, **turn** (per page or in bulk), **move** (drag with a mouse, or Move earlier/later buttons on touch), **duplicate**, **delete** or **insert a blank page** after. **Find blank pages** renders every page, measures ink against the paper tone (dark pages are never "blank") and selects the empty ones. Full **undo/redo** (100 steps), Revert all, keyboard shortcuts (R, [ ], Delete, Ctrl+Z/Y/A), and **Save only these** to export just the selection. Export rebuilds the PDF with pdf-lib (text, links and images stay intact; rotation is added on top of each page's own /Rotate; duplicates are independent). Handles up to 500 pages. Service worker `v39`.

### Added

- **Compress PDF** (`compress-pdf`) — a new tool with its own look (marigold "press" hero, live size dial, strength ladder, drag-to-compare). Pick a target size (500 KB–25 MB or custom) or a strength; the tool encodes real samples of your file to **predict the size at all five levels**, then chooses the gentlest level that fits (re-trying one step tighter if the real output misses). **Keep text** mode recompresses embedded JPEG/Flate images in place (8-bit RGB/gray, PNG predictors undone; masks, palettes, CMYK and 16-bit are skipped, never risked) so text and vectors stay untouched; **Flatten pages** renders 150-DPI masters once and re-encodes them for the smallest possible file. The recommended mode is chosen by looking inside the PDF; a result that would be larger than the original is never returned. Password-protected/damaged files get a clear per-file message. Service worker `v38`.

### Fixed

- **"Ink saved" now means the same thing everywhere.** The page slider badge showed the difference in percentage *points* (85% -> 10% coverage = "~75%") while the optimize summary and export metrics showed the *relative* drop (88%): the same page, two numbers, and points understate light notes (8% -> 4% coverage is half the ink but read "~4%"). Everything now goes through one function, `lib/optimizer/inkMath.ts` (`inkReductionPct` / `documentInkReductionPct`): relative drop, pinned-original pages save nothing, `null` (badge hidden) instead of "~0%" when a page had no ink. The badge reads "~88% less ink" with a tooltip that says it is an estimate of printed area, not a measurement of real ink or toner. Document-level numbers are unchanged. 20 tests, mutation-checked.

- QR Scanner no longer saves Wi-Fi QR payloads (which contain network passwords) in persistent browser history. Wi-Fi results remain available in the current session; older saved Wi-Fi entries are filtered when history loads.

- Batch cache writes now calculate required eviction space from net size growth, so a smaller page in the same batch offsets a larger one instead of unnecessarily evicting unrelated cached pages.
- Best-effort visual screenshots in CI now have a 180-second cap, keeping a slow screenshot flow from holding the required CI check indefinitely while still uploading any captures already completed.

- Processing cancellation is now isolated per run: aborting an earlier request cannot cancel a newer document job, and external abort listeners are removed after completion.

- Storage cache eviction now protects rows being replaced and waits for the eviction transaction to finish, preventing cache-size undercounting and over-budget IndexedDB data during single or batch writes.
- Failed or cancelled reprocessing now keeps the last successful page thumbnails intact, releases PDF.js/canvas resources on render errors, removes only partial progressive thumbnails, and preserves a single-page preview until the replacement is encoded and saved successfully.

- Mixed-polarity pages now use one shared dark-source policy across the processing kernel, white-box detector, and preservation guard, preventing a high dark-pixel ratio alone from forcing dark-slide processing.
- Reliability fixes: safer Blob URL lifetime for downloads; keep existing queue thumbnails until a valid replacement succeeds; disable downloads of stale merged PDFs during reorder; show preview regeneration errors; release PDF.js/canvas/thumbnail resources after failure; reject failed image encodes; use unique upload IDs; allow retrying invalid files; report Enhance queue overflow; prevent stale manual-region previews; fail exports when page embedding or cached page data is missing; surface IndexedDB write failures rather than completing with missing pages; cancel QR camera starts that resolve after Stop/unmount; single-page preview reprocessing now keeps the previous processed page when its required IndexedDB write fails, fixes the double-appended page index in preview storage keys, and retries IndexedDB open after transient failures without a full page reload.

- Dark Notes → Print layout preparation now shows PDF-engine/page progress, keeps a Back action available while waiting, and offers retry if preparation fails.
- Dark Notes → Print now recovers dim handwriting when a sparse dark slide would otherwise become blank, and the preservation guard detects this specific foreground-loss case.

### Changed

- Enhance Light PDF Step 3: improved page comparison with a keyboard-accessible slider; fixed scrolling so thumbnails are not covered by sticky panels; added a processing preview skeleton; corrected default output filenames; and hardened preview cancellation and temporary canvas cleanup.

### Added

- N-up PDF — live top→bottom preview (20 pre-render), auto-merge, 1/2/4/6/9-up, A4/Letter.
- Category chip dedupe — `Security Tools ×3` fixed → `PDF / Image / Security / Utility / Text` distinct.
- Docs overhaul — About/FAQ/User Guide expanded to 12 tools, Emerald theme docs, offline `v37` docs.

### Fixed

- Landing Emerald premium — hero stats `bg-white` for accessibility, footer floating glass polish.
- Lighthouse `accessibility 0.90 (warn)` — emerald palette now passes `budget` + `lighthouse` CI.

## [1.2.0] - 2026-08-28 — 12-Tool Suite

### Added

- **12 tools, one app** — `Dark Notes → Print`, `Enhance Light PDF`, `Protect PDF (AES-256)`, `PDF to Images`, `Merge PDF`, `Split PDF`, `Image to PDF`, `Password Generator`, `QR Studio (Generate+Scan)`, `Word Counter`, `Case Converter`, `N-up PDF` — all offline, all searchable via `lib/tools/registry.ts`.
- **ToolsBox** — search (title/alias/keyword), quick pills `Image→PDF / PDF→Images`, category chips `All · PDF Tools · Image Tools · Security Tools · Utility Tools · Text Tools`, 2→4 column cards with gradients & deep links `/tools/<slug>/`.
- **Categories** — `pdf (5), image (2), security (2), utility (1), text (2)` — drives filter & SEO.
- **Static routes** — `app/(app)/tools/[slug]/page.tsx` prerendered per tool, shareable URLs.
- **Offline all 12** — `public/sw.js v37` precaches `/ + /offline/ + 12 tool routes + icons + pdf worker + wasm` — 100% offline.

### Changed

- **Brand → Emerald** — Indigo/Violet (`#243BFF`) → Emerald/Mint/Teal/Cyan (`#10B981→#14B8A6→#06B6D4`) + liquid glass — hero, ToolsBox, card gradients.
- **Site URL** — `lib/site.ts` auto-detects `VERCEL_PROJECT_PRODUCTION_URL` → `https://print-optimizer.vercel.app/` (GitHub Pages fallback only).
- **Test suite** — `434 tests / 41 files` at 2026-08-28 (was `241` at 1.1.0).

### Fixed

- White-box CROPPED coords unified, 8-handle editor (`Drag on the page…`), PageGrid compact pills, ProcessingSettings rotary polish.

## [1.1.0] - 2026-08-18

### Added

- PWA **Install/Share card** in Settings drawer (A2HS + Web Share API, iOS guide).
- **Settings & Information Center** — `lib/menu` config-driven (Tools/Privacy/Community/Resources/Legal/Developer) + in-app Markdown docs (`public/content/`).
- **Smart PDF Rearrangement** — series detection + natural sort (numbers/ordinals/Roman/zero-pad) + drag & drop + one-click **Smart Arrange**.
- Brand icons `-v2` cache-busted, real-PDF fixtures (LCG `fixtures:gen` + sha256 goldens `pdfGoldens.json` + `altSha256`), menu unit tests.
- Home hero + feature strip.

### Fixed

- Golden determinism `updateMetadata:false`, buffer pool `RangeError`, Before/After blurry `slice()`, JS sharpen off-by-one → rolling 3-row, JSX break, Mojibake cleanup, worker pool hardening, a11y focus.
- See full technical list in [GitHub CHANGELOG](https://github.com/juyel-dev/Notes-Print-Optimizer/blob/main/CHANGELOG.md).

### Changed

- Re-licensed MIT → **JSL v1.0**; hardened GAS relay (15/60s, server `chat_id`); Install prompt in drawer only; `build` devtools-strip; shared sheet geometry; canvas pool.

### Performance

- 1-channel unsharp −18.1% process / fused HSV+classify −19.7%, zero-copy compose, lazy original re-render, cached PDF doc, **First Load JS 420 kB → 192 kB gzip**.
- V2 sequential is production (V1 parallel 2.4× slower / 11× mem).

### Removed

- `InstallBanner`/`InstallButton`, old navigator drawer content, outdated audit report.

## [1.0.0] - 2026-07-31

### Added

- Upload → Optimize → Layout → Export workflow; 1-up…10-up layout engine; WASM kernels (Rust) + worker pool + checkpoint (IndexedDB) + progressive thumbnails; platform-specific UI; PWA offline (SW) + metrics bus + GAS feedback + sample PDF generator; test suite + CI/CD.

### Fixed

- `headers()` static-export compat, `_headers`, vitest ` @/`, eslint flat, circular `views/types`, SW precache, autoprefixer, `useMonitor` leaks, unified `WorkflowPhase`.

### Changed

- CI `npm ci` + typecheck + `configure-pages`; README arch docs; removed `metadata.json`/`.aistudio`.

---

*Full technical Agent Changelog: [GitHub — CHANGELOG.md](https://github.com/juyel-dev/Notes-Print-Optimizer/blob/main/CHANGELOG.md)*
