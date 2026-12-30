// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { planOutputNames, runBatch, type BatchDeps, type BatchItem, type BatchInput } from '../../lib/batch/batchRunner';
import type { LayoutConfig, ProcessedPage, ProcessingParameters } from '../../lib/optimizer/types';
import { ParameterGenerator } from '../../lib/optimizer/parameterGenerator';
import { initialLayoutConfig } from '../../lib/workflow/workflowReducer';

const params = ParameterGenerator.getPresetParameters('PW_DARK_SLIDE');
const layout: LayoutConfig = { ...initialLayoutConfig, gridFormat: '2x3' };

const page = (i: number, before: number, after: number) =>
  ({ pageIndex: i, thumbnailDataUrl: `blob:thumb-${i}`, inkCoverageBeforePct: before, inkCoverageAfterPct: after }) as unknown as ProcessedPage;

const input = (name: string, bytes = 8): BatchInput => ({ id: `id-${name}`, name, buffer: new ArrayBuffer(bytes) });

interface Fake {
  deps: BatchDeps;
  calls: string[];
  maxConcurrent: () => number;
}

/** Fake deps that record the order of calls and how many documents are in flight at once. */
function fakeDeps(overrides: Partial<BatchDeps> = {}): Fake {
  const calls: string[] = [];
  let inFlight = 0;
  let max = 0;
  const deps: BatchDeps = {
    processDocument: async (_buf, pdfId, _p, onProgress) => {
      inFlight++;
      max = Math.max(max, inFlight);
      calls.push(`process:${pdfId}`);
      await Promise.resolve();
      onProgress(1, 2);
      await Promise.resolve();
      onProgress(2, 2);
      return { processedPages: [page(0, 80, 10), page(1, 80, 10)] };
    },
    compileLayout: async () => {
      calls.push('compile');
      await Promise.resolve();
      inFlight--;
      return new Blob(['%PDF-fake'], { type: 'application/pdf' });
    },
    cleanup: async (pdfId) => { calls.push(`cleanup:${pdfId}`); },
    ...overrides,
  };
  return { deps, calls, maxConcurrent: () => max };
}

const run = (inputs: BatchInput[], deps: BatchDeps, signal?: AbortSignal) => {
  const updates: BatchItem[][] = [];
  const promise = runBatch({ inputs, params, layout, deps, signal, onUpdate: (items) => updates.push(items) });
  return { promise, updates };
};

describe('planOutputNames', () => {
  it('derives "<name>-PrintReady.pdf" and keeps names unique (case-insensitive)', () => {
    expect(planOutputNames(['Lecture 1.pdf', 'Lecture 1.PDF', 'lecture 1.pdf', 'Notes.pdf'])).toEqual([
      'Lecture 1-PrintReady.pdf',
      'Lecture 1 (2)-PrintReady.pdf',
      'lecture 1 (3)-PrintReady.pdf',
      'Notes-PrintReady.pdf',
    ]);
  });
  it('strips filesystem-hostile characters and never produces an empty stem', () => {
    expect(planOutputNames(['a/b\\c:d*e?.pdf', '???.pdf', '.pdf'])).toEqual(['abcde-PrintReady.pdf', 'Document-PrintReady.pdf', 'Document (2)-PrintReady.pdf']);
  });
});

describe('runBatch', () => {
  it('processes files one after another, in order, never two at once', async () => {
    const fake = fakeDeps();
    const items = await run([input('a.pdf'), input('b.pdf'), input('c.pdf')], fake.deps).promise;
    expect(fake.maxConcurrent()).toBe(1);
    expect(items.map((i) => i.status)).toEqual(['done', 'done', 'done']);
    const processOrder = fake.calls.filter((c) => c.startsWith('process:')).map((c) => c.split('_').pop());
    expect(processOrder).toEqual(['0', '1', '2']);
  });

  it('returns a blob, page count and ink saved per file (same definition as everywhere else)', async () => {
    const items = await run([input('a.pdf')], fakeDeps().deps).promise;
    expect(items[0]).toMatchObject({ status: 'done', pages: 2, percent: 100, inkSavedPct: 88, outputName: 'a-PrintReady.pdf' });
    expect(items[0].blob).toBeInstanceOf(Blob);
  });

  it('one failing file does not stop the others, and its error text is user-safe', async () => {
    let n = 0;
    const fake = fakeDeps({
      processDocument: async (_b, pdfId, _p, onProgress) => {
        if (n++ === 1) throw new Error('pdfjs: InvalidPDFException at /secret/path');
        onProgress(1, 1);
        return { processedPages: [page(0, 50, 5)] };
      },
    });
    const items = await run([input('a.pdf'), input('bad.pdf'), input('c.pdf')], fake.deps).promise;
    expect(items.map((i) => i.status)).toEqual(['done', 'failed', 'done']);
    expect(items[1].error).toMatch(/could not process this file/i);
    expect(items[1].error).not.toMatch(/pdfjs|secret|Invalid/);
    expect(items[1].blob).toBeUndefined();
  });

  it('a layout failure marks only that file failed and still cleans up the processed pages', async () => {
    const cleanup = vi.fn(async () => undefined);
    const fake = fakeDeps({
      compileLayout: async () => { throw new Error('boom'); },
      cleanup,
    });
    const items = await run([input('a.pdf')], fake.deps).promise;
    expect(items[0].status).toBe('failed');
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect((cleanup.mock.calls[0] as unknown[])[1]).toHaveLength(2);
  });

  it('a PDF that yields no pages fails with a clear state instead of producing an empty file', async () => {
    const fake = fakeDeps({ processDocument: async () => ({ processedPages: [] }) });
    const items = await run([input('empty.pdf')], fake.deps).promise;
    expect(items[0].status).toBe('failed');
    expect(items[0].blob).toBeUndefined();
  });

  it('cleans up after EVERY file (success or failure) with that file\'s own id, so memory does not grow', async () => {
    const cleanup = vi.fn(async () => undefined);
    let n = 0;
    const fake = fakeDeps({
      processDocument: async (_b, _id, _p, onProgress) => {
        if (n++ === 0) throw new Error('x');
        onProgress(1, 1);
        return { processedPages: [page(0, 10, 5)] };
      },
      cleanup,
    });
    await run([input('a.pdf'), input('b.pdf')], fake.deps).promise;
    expect(cleanup).toHaveBeenCalledTimes(2);
    const ids = cleanup.mock.calls.map((c) => (c as unknown[])[0] as string);
    expect(new Set(ids).size).toBe(2); // distinct per-file cache ids
  });

  it('a cleanup that throws never hides the result', async () => {
    const fake = fakeDeps({ cleanup: async () => { throw new Error('idb gone'); } });
    const items = await run([input('a.pdf')], fake.deps).promise;
    expect(items[0].status).toBe('done');
  });

  it('hands the engine a COPY of the buffer: it may detach it, the original must stay intact', async () => {
    const original = input('a.pdf', 64);
    const fake = fakeDeps({
      processDocument: async (buf, _id, _p, onProgress) => {
        structuredClone(buf, { transfer: [buf] }); // what a worker hand-off does
        onProgress(1, 1);
        return { processedPages: [page(0, 10, 5)] };
      },
    });
    await run([original], fake.deps).promise;
    expect(original.buffer.byteLength).toBe(64);
  });

  it('forwards the exact settings to the engine and the layout step', async () => {
    const processDocument = vi.fn(async (_b: ArrayBuffer, _id: string, _p: ProcessingParameters, onProgress: (c: number, t: number) => void) => {
      onProgress(1, 1);
      return { processedPages: [page(0, 10, 5)] };
    });
    const compileLayout = vi.fn(async (_pages: ProcessedPage[], _layout: LayoutConfig) => new Blob(['x']));
    await run([input('a.pdf')], { ...fakeDeps().deps, processDocument, compileLayout }).promise;
    expect(processDocument.mock.calls[0][2]).toBe(params);
    expect(compileLayout.mock.calls[0][1]).toBe(layout);
  });

  it('publishes independent snapshots; percent never exceeds 99 until the file is really done', async () => {
    const { promise, updates } = run([input('a.pdf')], fakeDeps().deps);
    await promise;
    const percents = updates.map((u) => u[0].percent);
    expect(percents.slice(0, -1).every((p) => p <= 99)).toBe(true);
    expect(percents.at(-1)).toBe(100);
    const laterStatus = updates[1][0].status;
    expect(laterStatus).not.toBe('done');
    updates[0][0].status = 'done'; // mutating one snapshot must not leak into any other
    expect(updates[1][0].status).toBe(laterStatus);
    expect(updates[0][0]).not.toBe(updates[1][0]);
  });
});

describe('runBatch cancellation', () => {
  it('abort before start: nothing is processed, everything is "cancelled"', async () => {
    const fake = fakeDeps();
    const controller = new AbortController();
    controller.abort();
    const items = await run([input('a.pdf'), input('b.pdf')], fake.deps, controller.signal).promise;
    expect(items.map((i) => i.status)).toEqual(['cancelled', 'cancelled']);
    expect(fake.calls).toEqual([]);
  });

  it('abort between files: finished files are kept, the rest are cancelled', async () => {
    const controller = new AbortController();
    let compiled = 0;
    const fake = fakeDeps({
      compileLayout: async () => {
        if (++compiled === 1) controller.abort(); // user presses Cancel while file 1 finishes
        return new Blob(['ok']);
      },
    });
    const items = await run([input('a.pdf'), input('b.pdf'), input('c.pdf')], fake.deps, controller.signal).promise;
    expect(items.map((i) => i.status)).toEqual(['done', 'cancelled', 'cancelled']);
    expect(items[0].blob).toBeInstanceOf(Blob);
  });

  it('abort in the middle of a file: that file and the rest are cancelled, earlier results kept, cleanup still runs', async () => {
    const controller = new AbortController();
    const cleanup = vi.fn(async () => undefined);
    let n = 0;
    const fake = fakeDeps({
      processDocument: async (_b, _id, _p, onProgress) => {
        if (n++ === 1) controller.abort();
        onProgress(1, 2); // the runner turns this into a CANCELLED throw
        return { processedPages: [page(0, 10, 5)] };
      },
      cleanup,
    });
    const items = await run([input('a.pdf'), input('b.pdf'), input('c.pdf')], fake.deps, controller.signal).promise;
    expect(items.map((i) => i.status)).toEqual(['done', 'cancelled', 'cancelled']);
    expect(items[1].blob).toBeUndefined();
    expect(items[1].error).toBeUndefined(); // cancelling is not an error
    expect(cleanup).toHaveBeenCalledTimes(2);
  });
});
