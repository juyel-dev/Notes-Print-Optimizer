/**
 * Loads the REAL committed wasm binary (public/wasm) through the production
 * loader (lib/wasm/loader.ts), inside Node.
 *
 * Why this exists: under vitest the loader's `import('/wasm/npo_wasm.js')`
 * cannot resolve, so `ensureWasmKernels()` silently falls back to the JS
 * kernels. A "wasm vs JS" test written on top of that compares JS with JS and
 * passes vacuously. This helper points the loader at the file system and
 * THROWS if the binary does not actually load, so such a test cannot go green
 * by accident.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import { ensureWasmKernels, isWasmLoaded } from '../../lib/wasm/loader';
import type { IWasmKernels } from '../../lib/wasm/types';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');

const ORIGINAL_BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH;

/** Call from afterAll: undoes the global fetch stub and the env override made by loadRealWasmKernels(). */
export function restoreRealWasmEnv(): void {
  vi.unstubAllGlobals();
  if (ORIGINAL_BASE_PATH === undefined) delete process.env.NEXT_PUBLIC_BASE_PATH;
  else process.env.NEXT_PUBLIC_BASE_PATH = ORIGINAL_BASE_PATH;
}

export async function loadRealWasmKernels(): Promise<IWasmKernels> {
  // loader builds `${NEXT_PUBLIC_BASE_PATH}/wasm/npo_wasm.js`
  process.env.NEXT_PUBLIC_BASE_PATH = PUBLIC_DIR;

  // wasm-bindgen glue fetches the .wasm next to itself; Node's fetch has no file:// support.
  vi.stubGlobal('fetch', async (input: unknown) => {
    const raw = String(input);
    const file = path.resolve(raw.startsWith('file://') ? fileURLToPath(raw) : raw);
    // resolve() first so `..` segments cannot escape public/
    if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file)) {
      return new Response('not found', { status: 404 });
    }
    return new Response(fs.readFileSync(file), {
      status: 200,
      headers: { 'Content-Type': 'application/wasm' },
    });
  });

  const kernels = await ensureWasmKernels();
  if (!isWasmLoaded()) {
    throw new Error(
      'Real wasm binary did not load (loader fell back to JS). Refusing to run: a wasm-vs-JS test would compare JS with JS.'
    );
  }
  return kernels;
}

/** Small deterministic PRNG so test inputs (and golden hashes) never change between runs. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
