/**
 * Batch mode for Dark Print: process EACH uploaded PDF on its own (instead of merging them into one document)
 * with the user's current settings, and produce one print-ready PDF per file.
 *
 * Design choices that matter:
 *  - Strictly sequential. The processing engine is a singleton; two documents at once would corrupt each other
 *    and double the memory on phones.
 *  - One file failing never stops the others; it is reported on its own row.
 *  - Per-file cleanup (page cache + blob URLs) always runs, success or failure, so memory does not grow with
 *    the number of files.
 *  - Cancel stops at the next progress tick; files not started become "cancelled", finished ones are kept.
 *  - No per-page review happens in batch: excluded pages, manual white-box fixes and "keep original" pins are
 *    NOT applied (they belong to one open document). Automatic page-aware processing is.
 * The heavy services are injected (and lazily imported by default) so the control flow is unit-testable.
 */
import type { LayoutConfig, ProcessedPage, ProcessingParameters } from '../optimizer/types';
import { documentInkReductionPct } from '../optimizer/inkMath';
import { sanitizeBaseName } from '../shared/filename';

export interface BatchInput {
  id: string;
  name: string;
  buffer: ArrayBuffer;
}

export type BatchStatus = 'waiting' | 'processing' | 'done' | 'failed' | 'cancelled';

export interface BatchItem {
  id: string;
  name: string;
  /** File name inside the ZIP / for the single download. Unique within the batch. */
  outputName: string;
  status: BatchStatus;
  /** 0-100 while processing. */
  percent: number;
  pages?: number;
  /** Estimated drop in printed area (see lib/optimizer/inkMath.ts), null when not measurable. */
  inkSavedPct?: number | null;
  blob?: Blob;
  /** Short, user-safe message. */
  error?: string;
}

export interface BatchDeps {
  processDocument: (
    buffer: ArrayBuffer,
    pdfId: string,
    params: ProcessingParameters,
    onProgress: (current: number, total: number) => void,
  ) => Promise<{ processedPages: ProcessedPage[] }>;
  compileLayout: (pages: ProcessedPage[], layout: LayoutConfig) => Promise<Blob>;
  cleanup: (pdfId: string, pages: ProcessedPage[]) => Promise<void>;
}

export interface RunBatchOptions {
  inputs: readonly BatchInput[];
  params: ProcessingParameters;
  layout: LayoutConfig;
  signal?: AbortSignal;
  /** Called with a fresh snapshot after every change. */
  onUpdate: (items: BatchItem[]) => void;
  deps?: BatchDeps;
}

const CANCELLED = 'CANCELLED';

/** "Lecture 1.pdf" -> "Lecture 1-PrintReady.pdf"; duplicates become "Lecture 1 (2)-PrintReady.pdf". */
export function planOutputNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const stem = sanitizeBaseName(name.replace(/\.pdf$/i, '')) || 'Document';
    let candidate = `${stem}-PrintReady.pdf`;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${sanitizeBaseName(`${stem} (${n})`)}-PrintReady.pdf`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

async function defaultDeps(): Promise<BatchDeps> {
  const [{ OptimizationService }, { LayoutService }, { pwOptimizerStorage }, { memoryManager }] = await Promise.all([
    import('../services/OptimizationService'),
    import('../services/LayoutService'),
    import('../optimizer/storage'),
    import('../optimizer/memoryManager'),
  ]);
  return {
    processDocument: (buffer, pdfId, params, onProgress) =>
      new OptimizationService().processDocument(buffer, pdfId, params.preset, (current, total) => onProgress(current, total), undefined, params),
    compileLayout: async (pages, layout) => (await LayoutService.compilePrintLayout(pages, layout)).finalPdfBlob,
    cleanup: async (pdfId, pages) => {
      for (const page of pages) memoryManager.revokeBlobUrl(page.thumbnailDataUrl);
      memoryManager.revokeTaggedBlobUrls('sheet-preview');
      await pwOptimizerStorage.clearCache(pdfId);
    },
  };
}

export async function runBatch(options: RunBatchOptions): Promise<BatchItem[]> {
  const { inputs, params, layout, signal, onUpdate } = options;
  const deps = options.deps ?? (await defaultDeps());
  const outputNames = planOutputNames(inputs.map((i) => i.name));
  const items: BatchItem[] = inputs.map((input, index) => ({
    id: input.id,
    name: input.name,
    outputName: outputNames[index],
    status: 'waiting',
    percent: 0,
  }));
  const publish = () => onUpdate(items.map((item) => ({ ...item })));
  publish();

  const batchId = Date.now();
  for (let index = 0; index < inputs.length; index++) {
    const item = items[index];
    if (signal?.aborted) {
      for (let rest = index; rest < items.length; rest++) items[rest].status = 'cancelled';
      publish();
      break;
    }
    item.status = 'processing';
    publish();

    const pdfId = `pw_batch_${batchId}_${index}`;
    let pages: ProcessedPage[] = [];
    try {
      const result = await deps.processDocument(
        // The engine may take ownership of (detach) the buffer it is given; the original stays usable.
        inputs[index].buffer.slice(0),
        pdfId,
        params,
        (current, total) => {
          if (signal?.aborted) throw new Error(CANCELLED);
          item.percent = total > 0 ? Math.min(99, Math.round((current / total) * 100)) : 0;
          publish();
        },
      );
      pages = result.processedPages;
      if (signal?.aborted) throw new Error(CANCELLED);
      if (pages.length === 0) throw new Error('No pages found in this PDF.');
      item.blob = await deps.compileLayout(pages, layout);
      item.pages = pages.length;
      item.inkSavedPct = documentInkReductionPct(pages);
      item.percent = 100;
      item.status = 'done';
    } catch (error) {
      item.blob = undefined;
      if (error instanceof Error && error.message === CANCELLED) {
        item.status = 'cancelled';
      } else {
        item.status = 'failed';
        item.error = 'Could not process this file. It may be damaged, protected, or too large for this device.';
      }
    } finally {
      try {
        await deps.cleanup(pdfId, pages);
      } catch {
        /* cleanup is best effort; never let it hide the real result */
      }
      publish();
    }
  }
  return items.map((item) => ({ ...item }));
}
