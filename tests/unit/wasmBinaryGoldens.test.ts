// @vitest-environment node
/**
 * Byte-exact regression net for the committed WASM binary (public/wasm).
 *
 * Every kernel is run on deterministic synthetic pages and a hash of its output
 * is compared with tests/fixtures/wasm/wasmGoldens.json. Any behaviour change in
 * the binary (a "harmless" optimisation, a compiler/flag bump, a rust edit)
 * fails here unless the goldens are regenerated on purpose:
 *
 *   WASM_UPDATE_GOLDENS=1 npx vitest run tests/unit/wasmBinaryGoldens.test.ts
 *
 * Only regenerate with a written justification (same rule as PDF_UPDATE_GOLDENS):
 * output quality must not silently change.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadRealWasmKernels, restoreRealWasmEnv, seededRandom } from '../helpers/loadRealWasm';
import type { IWasmKernels } from '../../lib/wasm/types';

const GOLDEN_FILE = path.resolve(__dirname, '../fixtures/wasm/wasmGoldens.json');
const UPDATE = process.env.WASM_UPDATE_GOLDENS === '1';

type Kind = 'dark' | 'light' | 'noise' | 'flat';
const KINDS: Kind[] = ['dark', 'light', 'noise', 'flat'];
// 3x5 / odd sizes catch edge handling; 640x480 exercises the real loops.
// 1x1 is deliberately absent: process_page / dilate_mask trap on images smaller than 3px (identically in the
// old and new binary), and a trapped wasm instance is unusable afterwards, which would cascade into false diffs.
const SIZES: Array<[number, number]> = [[3, 5], [17, 9], [101, 77], [255, 256], [640, 480]];

function makePage(kind: Kind, w: number, h: number): Uint8ClampedArray {
  const rnd = seededRandom(0xc0ffee ^ (w * 7919 + h * 104729) ^ kind.length);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const x = i % w, y = (i / w) | 0;
    let r: number, g: number, b: number;
    if (kind === 'dark') {
      r = g = b = 15 + ((x + y) % 13);
      if (rnd() < 0.1) { r = 235; g = 230; b = 210; }
      if (x % 50 < 10 && y % 40 < 12) { r = 240; g = 110; b = 20; }
    } else if (kind === 'light') {
      r = g = b = 248;
      if (rnd() < 0.07) r = g = b = (rnd() * 80) | 0;
      if (y % 60 < 2) { r = 30; g = 60; b = 210; }
    } else if (kind === 'noise') {
      r = (rnd() * 256) | 0; g = (rnd() * 256) | 0; b = (rnd() * 256) | 0;
    } else {
      r = g = b = 128;
    }
    px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = 255;
  }
  return px;
}

function hashOf(v: unknown): string {
  if (typeof v === 'number') return `num:${Object.is(v, -0) ? '-0' : String(v)}`;
  if (v === undefined) return 'void';
  const a = v as ArrayBufferView;
  return createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex').slice(0, 16);
}

/** Runs fn; a throw becomes a stable marker so a new panic (or a fixed one) shows up as a diff. */
function run(fn: () => unknown): string {
  try { return hashOf(fn()); } catch { return 'THROWS'; }
}

function toMask01(m: Uint8Array): Uint8Array {
  return Uint8Array.from(m, (v) => (v ? 1 : 0));
}

function computeAll(k: IWasmKernels): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kind of KINDS) {
    for (const [w, h] of SIZES) {
      const n = w * h;
      const px = makePage(kind, w, h);
      const key = (name: string) => `${kind}/${w}x${h}/${name}`;
      const mask = () => toMask01(k.classifyFused!(px, n));

      out[key('inkCoverage128')] = run(() => k.inkCoverage(px, n, 128));
      out[key('rgbToHsvBatch')] = run(() => k.rgbToHsvBatch(px, n));
      out[key('classifyFused')] = run(() => k.classifyFused!(px, n));
      out[key('classifyColors')] = run(() => k.classifyColors(k.rgbToHsvBatch(px, n), n));
      out[key('connectedComponents')] = run(() => k.connectedComponents(mask(), w, h));
      out[key('removeNoise')] = run(() => { const m = mask(); k.removeNoise(m, w, h); return m; });
      out[key('stripDecorativeFills')] = run(() => { const m = mask(); k.stripDecorativeFills(m, w, h); return m; });
      for (const ks of [3, 5]) {
        out[key(`dilateMask_ks${ks}`)] = run(() => { const m = mask(); k.dilateMask(m, w, h, ks); return m; });
      }
      out[key('unsharpMask')] = run(() => { const c = new Uint8ClampedArray(px); k.unsharpMask(c, w, h, 0.5); return c; });
      // Despite the "1-channel" wording in types.ts, the Rust kernel indexes RGBA (stride 4) with R=G=B.
      // Passing a w*h buffer traps ("unreachable") and a trapped wasm instance is unusable afterwards.
      out[key('unsharpMaskBW')] = run(() => {
        const c = new Uint8ClampedArray(n * 4);
        for (let i = 0; i < n; i++) { c[i * 4] = c[i * 4 + 1] = c[i * 4 + 2] = px[i * 4]; c[i * 4 + 3] = 255; }
        k.unsharpMaskBW!(c, w, h, 0.7);
        return c;
      });
      for (const smart of [true, false]) for (const dark of [true, false]) for (const ks of [0, 3, 5]) {
        out[key(`processPage_${smart ? 'smart' : 'plain'}_${dark ? 'dark' : 'light'}_ks${ks}`)] =
          run(() => k.processPage!(new Uint8Array(px), w, h, smart, dark, ks, 0.4));
      }
    }
  }
  return out;
}

let actual: Record<string, string>;

beforeAll(async () => {
  const kernels = await loadRealWasmKernels(); // throws if the real binary does not load
  actual = computeAll(kernels);
}, 120_000);

afterAll(() => restoreRealWasmEnv());

describe('WASM binary byte-exact goldens', () => {
  if (UPDATE) {
    it('writes goldens (WASM_UPDATE_GOLDENS=1)', () => {
      fs.mkdirSync(path.dirname(GOLDEN_FILE), { recursive: true });
      const sorted = Object.fromEntries(Object.entries(actual).sort(([a], [b]) => (a < b ? -1 : 1)));
      fs.writeFileSync(GOLDEN_FILE, JSON.stringify(sorted, null, 1) + '\n');
      expect(Object.keys(sorted).length).toBeGreaterThan(100);
    });
    return;
  }

  it('matches every golden hash (kernels, page types, sizes, process_page modes)', () => {
    expect(fs.existsSync(GOLDEN_FILE), 'goldens missing: run once with WASM_UPDATE_GOLDENS=1').toBe(true);
    const golden: Record<string, string> = JSON.parse(fs.readFileSync(GOLDEN_FILE, 'utf8'));
    expect(Object.keys(actual).sort()).toEqual(Object.keys(golden).sort());
    const diffs = Object.keys(golden).filter((key) => actual[key] !== golden[key]);
    expect(
      diffs.slice(0, 20).map((d) => `${d}: expected ${golden[d]} got ${actual[d]}`),
      `${diffs.length} of ${Object.keys(golden).length} kernel outputs changed. Output quality must not change silently.`
    ).toEqual([]);
  });

  it('is not vacuous: real wasm produced non-trivial, distinct output', () => {
    const hashes = new Set(Object.values(actual));
    expect(hashes.size).toBeGreaterThan(50);
    // A trapped wasm instance cascades into more failures, so any throw is a hard failure, never a golden.
    const throws = Object.entries(actual).filter(([, v]) => v === 'THROWS').map(([k]) => k);
    expect(throws.slice(0, 10), 'kernel call(s) trapped').toEqual([]);
  });
});
