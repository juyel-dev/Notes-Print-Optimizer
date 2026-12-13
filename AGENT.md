# AGENT.md — Prime Directive for AI Agents

> **Read this file FIRST on every session.** It is the 60-second brain-load for any AI touching this repo. For deep spec see `README.md`.

## 1. What you are building

**Print Optimizer — 14-tool, 100% offline, static-export PWA.** No server. All PDFs/images/QR/passwords processed on-device (WASM + Workers + pdf-lib + pdfjs). Deploy: static `out/` → Vercel.

## 2. The one rule that matters

**`lib/tools/registry.ts:TOOL_REGISTRY` is the single source of truth.** 14 tools, each with stable `slug` → `/tools/<slug>/`. Never hardcode a tool elsewhere.

Adding a tool = 7 atomic steps (see `README.md §5`):

1. `TOOL_REGISTRY` entry
2. `public/sw.js:TOOL_ROUTES` entry
3. `generateStaticParams` auto-works — no page needed
4. `CATEGORY_ORDER` + `ToolsBox.tsx:labelMap` if new category
5. OG card `public/og/<slug>.png` (1200×630) + `OG_CARD_NAMES` in `lib/site.ts` — same repo, no external image repo
6. `public/sw.js:VERSION++` (`v40` at HEAD)
7. Human docs: `public/content/*` + `CHANGELOG.md`

Renaming a `slug` is a **breaking URL change**.

## 3. Categories (5)

`ToolCategory = 'pdf'|'image'|'security'|'text'|'utility'` ordered `pdf > image > security > utility > text`.

- `pdf` (7): dark-print, enhance, merge, split, n-up, compress, organize
- `image` (2): pdf-to-images, image-to-pdf
- `security` (2): protect, password-gen
- `utility` (1): qr-gen
- `text` (2): word-count, case-convert

Label map lives in `components/tools/ToolsBox.tsx:108` — keep synced. Duplicate label bug fixed in `d999346` (was `Security Tools ×3`).

## 4. Branch & gate

- **Repo:** `juyel-dev/Notes-Print-Optimizer` (single repo — there is **no fork**). `main` is production; `ci` is required.
- **Workflow:** feature branch → push → PR to `main` → wait for `ci` green → squash merge. Never push to `main` directly.
- **Gate before ANY push:**

```
npx tsc --noEmit && npm run lint && npm run test && npm run build
# then optionally: npx serve out -l 4180 && npm run test:smoke
```

Suite: Vitest (unit/golden) + Playwright (smoke, routing, a11y, PDF-tool flows). Test counts change — never hardcode them. Gate is *all green*.

## 5. Theme & PWA

- **Theme:** Cobalt Ink + Marigold `#5B7FFF/#3654D9/#F2A93C` + glass. Rebrand 2026-09 — Emerald/Mint/Teal/Cyan retired (see CHANGELOG). Do NOT reintroduce violet/indigo (`#243BFF`/`#4338ca`) or the old teal/cyan (`#14B8A6`/`#06B6D4`) as primary/accent — those are now retired brand hexes too.
- **Icons:** `public/icon-master.png` → `scripts/apply-icon-art.mjs` → `icon-*-v2.png` — never reuse name.
- **SW:** `public/sw.js v40` — precaches `/, /offline/, 14×/tools/<slug>/, icons, vendor/pdf*.mjs, wasm/*`. Bump `VERSION` on precache change. SW answers exactly one non-GET: the share-target POST to `/share-target/` (manifest `share_target`; parks PDFs in the unversioned `npo-share` cache, `SharedFileService` takes them out). Never widen that match; the feedback POST must stay untouched.

## 6. What NOT to do

- Do not push to `juyel-dev:main` directly.
- Do not regen goldens without `PDF_UPDATE_GOLDENS=1` + justification (`tests/fixtures/pdf/pdfGoldens.json` byte-exact).
- User settings persistence is `lib/workflow/savedSettings.ts` (key `npo.settings.v1`, validated field by field). A new persisted field needs: validator + test + privacy-policy wording; per-document fields (banner crop, header title...) must NOT be persisted. Clear Cache must keep forgetting it.
- Batch mode (`lib/batch/batchRunner.ts`): sequential only (singleton engine), per-file cleanup in `finally`, never applies per-document manual state. Do not parallelise it.
- "Ink saved" is ALWAYS `lib/optimizer/inkMath.ts` (relative drop of coverage, estimate not a physical measurement); never recompute it inline.
- Same for the WASM binary: `WASM_UPDATE_GOLDENS=1` + justification (`tests/fixtures/wasm/wasmGoldens.json`). A wasm test must load the real binary via `tests/helpers/loadRealWasm.ts` — plain `ensureWasmKernels()` silently falls back to JS under vitest.
- Do not change engine default (`npo-pixel-v2` sequential is prod; V1 parallel 2.4× slower / 11× mem).
- Do not add network calls — `app/layout.tsx` CSP allows only `script.google.com` (feedback) + self/blob/data/wasm-unsafe-eval.
- Do not edit `out/`; do not commit secrets.

## 7. Fast file map

| Need | File |
|---|---|
| Add tool | `lib/tools/registry.ts` |
| Search / chips | `lib/tools/search.ts`, `components/tools/ToolsBox.tsx` |
| Offline / precache | `public/sw.js`, `app/manifest.ts` |
| SEO / site URL | `lib/site.ts`, `app/layout.tsx`, `app/sitemap.ts` |
| Dark-print kernels | `lib/kernels/whiteBox.ts`, `lib/optimizer/engine/v2/*` |
| N-up geometry | `lib/nup/nupLayout.ts` |
| QR / Protect / Merge / Split | `components/qrgen/`, `components/protect/`, `lib/tomerge/`, `lib/tosplit/` |
| State | `lib/workflow/workflowReducer.ts` |
| Tests | `tests/unit/siteContract.test.ts` (frozen names), `tests/smoke/*` |

## 8. Evidence discipline

Per `tests/benchmarks/BASELINE.md` + `ENGINEERING_ASSESSMENT.md`: AC power, `--workers=1`, paired A/B alternating, 0 byte-diff goldens. See `CONTRIBUTING.md` for commit convention.

**When stuck:** Read `README.md` full, `tests/benchmarks/ENGINEERING_ASSESSMENT.md` for perf decisions, `lib/site.ts` for URL logic.
