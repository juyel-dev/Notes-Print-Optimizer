import type { IWasmKernels } from './types';
import { jsKernels } from './jsFallback';

let wasmModule: IWasmKernels | null = null;
let initPromise: Promise<IWasmKernels> | null = null;
let simdActive = false;

function basePath(): string {
  return process.env.NEXT_PUBLIC_BASE_PATH || '';
}

/**
 * Feature-detects WebAssembly 128-bit SIMD (`simd128`) support using a minimal
 * valid `v128.const` module without throwing in older engines.
 */
export function supportsWasmSimd(): boolean {
  if (typeof WebAssembly === 'undefined' || typeof WebAssembly.validate !== 'function') {
    return false;
  }
  const simdProbe = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b,
    0x03, 0x02, 0x01, 0x00,
    0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00, 0xfd, 0x0f, 0xfd, 0x62, 0x0b,
  ]);
  try {
    return WebAssembly.validate(simdProbe);
  } catch {
    return false;
  }
}

async function importWasmBundle(glueName: string, binaryName: string): Promise<Record<string, unknown>> {
  const glueUrl = `${basePath()}/wasm/${glueName}`;
  const wasm = await import(/* webpackIgnore: true */ glueUrl);

  if (typeof wasm.default === 'function') {
    try {
      await wasm.default();
    } catch {
      const resp = await fetch(`${basePath()}/wasm/${binaryName}`);
      if (!resp.ok) {
        throw new Error(`Failed to fetch ${binaryName}: ${resp.status}`);
      }
      const mod = await WebAssembly.compile(await resp.arrayBuffer());
      wasm.initSync({ module_or_path: mod });
    }
  }
  return wasm as Record<string, unknown>;
}

async function loadWasm(): Promise<IWasmKernels | null> {
  try {
    let wasm: Record<string, unknown> | null = null;
    if (supportsWasmSimd()) {
      try {
        wasm = await importWasmBundle('npo_wasm_simd.js', 'npo_wasm_simd_bg.wasm');
        simdActive = true;
      } catch {
        simdActive = false;
      }
    }
    if (!wasm) {
      wasm = await importWasmBundle('npo_wasm.js', 'npo_wasm_bg.wasm');
      simdActive = false;
    }

    const exports = wasm as {
      rgb_to_hsv_batch: (rgba: Uint8Array, pixel_count: number) => Float32Array;
      classify_colors: (hsv: Float32Array, pixel_count: number) => Uint8Array;
      classify_fused: (rgba: Uint8Array, pixel_count: number) => Uint8Array;
      connected_components: (mask: Uint8Array, width: number, height: number) => Int32Array;
      strip_decorative_fills: (mask: Uint8Array, width: number, height: number) => void;
      remove_noise: (mask: Uint8Array, width: number, height: number) => void;
      dilate_mask: (mask: Uint8Array, width: number, height: number, ks: number) => void;
      unsharp_mask: (data: Uint8Array, width: number, height: number, amt: number) => void;
      unsharp_mask_bw: (data: Uint8Array, width: number, height: number, amt: number) => void;
      ink_coverage: (data: Uint8Array, pixel_count: number, threshold: number) => number;
      process_page: (rgba: Uint8Array, width: number, height: number, invert_mode_smart: boolean, is_dark: boolean, dilation_ks: number, sharpen_amount: number) => Uint8Array;
    };
    const kernels: IWasmKernels = {
      rgbToHsvBatch(rgba: Uint8ClampedArray, pixelCount: number) {
        return exports.rgb_to_hsv_batch(new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength), pixelCount);
      },
      classifyColors(hsv: Float32Array, pixelCount: number) {
        return exports.classify_colors(hsv, pixelCount);
      },
      connectedComponents(mask: Uint8Array, w: number, h: number) {
        return exports.connected_components(mask, w, h);
      },
      stripDecorativeFills(mask: Uint8Array, w: number, h: number) {
        exports.strip_decorative_fills(mask, w, h);
      },
      removeNoise(mask: Uint8Array, w: number, h: number) {
        exports.remove_noise(mask, w, h);
      },
      dilateMask(mask: Uint8Array, w: number, h: number, ks: number) {
        exports.dilate_mask(mask, w, h, ks);
      },
      unsharpMask(data: Uint8ClampedArray, w: number, h: number, amt: number) {
        exports.unsharp_mask(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), w, h, amt);
      },
      inkCoverage(data: Uint8ClampedArray, pixelCount: number, threshold: number) {
        return exports.ink_coverage(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), pixelCount, threshold);
      },
    };
    if (typeof exports.process_page === 'function') {
      kernels.processPage = (rgba, width, height, invertModeSmart, isDark, dilationKs, sharpenAmount) =>
        exports.process_page(rgba, width, height, invertModeSmart, isDark, dilationKs, sharpenAmount);
    }
    if (typeof exports.unsharp_mask_bw === 'function') {
      kernels.unsharpMaskBW = (data, w, h, amt) => {
        exports.unsharp_mask_bw(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), w, h, amt);
      };
    }
    if (typeof exports.classify_fused === 'function') {
      kernels.classifyFused = (rgba, pixelCount) =>
        exports.classify_fused(new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength), pixelCount);
    }
    return kernels;
  } catch (e) {
    console.warn('[WASM] Failed to load wasm module, using JS fallback:', e);
    return null;
  }
}

export async function ensureWasmKernels(): Promise<IWasmKernels> {
  if (wasmModule) return wasmModule;
  if (initPromise) return initPromise;
  initPromise = loadWasm().then((mod) => {
    wasmModule = mod;
    return wasmModule ?? jsKernels;
  });
  return initPromise;
}

export function getKernels(): IWasmKernels {
  return wasmModule ?? jsKernels;
}

export function isWasmLoaded(): boolean {
  return wasmModule !== null;
}

export function isWasmSimdActive(): boolean {
  return simdActive;
}
