/**
 * pixel.worker - Web Worker for pixel processing.
 *
 * Production optimizations:
 * - Removed dead bufferedPages array (was never consumed, leaked memory)
 * - Direct postMessage with transferable buffer (zero-copy to main thread)
 * - Lazy WASM (SIMD-preferred) & optional WebGPU initialization
 */
import { calculateInkCoverage, setWasmKernelsHooks } from '../kernels';
import { processPageWithWhiteBoxHeal } from '../kernels/whiteBox';
import { ensureWasmKernels, isWasmSimdActive } from '../wasm/loader';
import { processSimpleInvertWebGpu } from './webgpuBackend';
import type { ComputeBackend, WorkerRequest, WorkerResponse } from './protocol';

const workerSelf = self as unknown as DedicatedWorkerGlobalScope;
let initialized = false;

async function ensureInit(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    const kernels = await ensureWasmKernels();
    setWasmKernelsHooks(kernels);
  } catch {
    /* WASM not available, JS fallback will be used */
  }
}

workerSelf.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;

  if (msg.type === 'PING') {
    workerSelf.postMessage({ type: 'PONG' } satisfies WorkerResponse);
    return;
  }

  if (msg.type === 'TERMINATE') {
    workerSelf.close();
    return;
  }

  if (msg.type === 'PROCESS_PIXEL') {
    const { task } = msg;
    try {
      await ensureInit();
      const srcData = new Uint8ClampedArray(task.buffer);
      let backendUsed: ComputeBackend = isWasmSimdActive() ? 'wasm-simd' : 'wasm';
      let resultBuffer: ArrayBuffer | null = null;
      let resultWidth = task.width;
      let resultHeight = task.height;
      let whiteBoxRegions: Array<{ x: number; y: number; width: number; height: number }> | undefined;
      let preservationGuardTriggered: boolean | undefined;

      // Fast WebGPU compute path when explicitly requested for simple dark-note inversion
      if (task.preferredBackend === 'webgpu' && task.params.invertMode === 'simple') {
        const bgThresh = (task.params.backgroundWhiteningThreshold ?? 45) / 255;
        const contrast = task.params.contrastEnhancement ?? 1.15;
        const gpuOut = await processSimpleInvertWebGpu(srcData, task.width, task.height, bgThresh, contrast);
        if (gpuOut) {
          resultBuffer = gpuOut;
          backendUsed = 'webgpu';
        }
      }

      if (!resultBuffer) {
        /* Kernel process + auto white-box heal (dark pages). Regions travel
           with the result for UI badges / future manual editor. */
        const healed = processPageWithWhiteBoxHeal(srcData, task.width, task.height, task.params, task.profile);
        resultBuffer = healed.buffer;
        resultWidth = healed.width;
        resultHeight = healed.height;
        whiteBoxRegions = healed.whiteBoxRegions;
        preservationGuardTriggered = healed.preservationGuardTriggered;
      }

      /* Zero-copy ink coverage on raw buffers */
      const inkBefore = calculateInkCoverage(srcData);
      const inkAfter = calculateInkCoverage(resultBuffer);

      const response: WorkerResponse = {
        type: 'PIXEL_PROCESSED',
        taskId: task.taskId,
        pageIndex: task.pageIndex,
        buffer: resultBuffer,
        width: resultWidth,
        height: resultHeight,
        inkBefore,
        inkAfter,
        backendUsed,
        whiteBoxRegions,
        preservationGuardTriggered,
      };
      /* Transfer buffer ownership to main thread (zero-copy) */
      workerSelf.postMessage(response, [resultBuffer]);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      workerSelf.postMessage({ type: 'ERROR', taskId: task.taskId, error: message } satisfies WorkerResponse);
    }
    return;
  }

  if (msg.type === 'GET_BUFFER_STATS') {
    workerSelf.postMessage({
      type: 'BUFFER_STATS',
      bufferedCount: 0,
      maxBuffered: 0,
    } satisfies WorkerResponse);
    return;
  }

  if (msg.type === 'CANCEL') {
    return;
  }
};
