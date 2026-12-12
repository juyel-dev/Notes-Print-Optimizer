import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const downloadBlob = vi.fn();
vi.mock('../../lib/services/ExportService', () => ({ ExportService: { downloadBlob: (...a: unknown[]) => downloadBlob(...a) } }));

import { BatchProcessPanel } from '../../components/batch/BatchProcessPanel';
import type { BatchItem, RunBatchOptions } from '../../lib/batch/batchRunner';
import type { UploadedPdfItem } from '../../lib/workflow/types';
import { ParameterGenerator } from '../../lib/optimizer/parameterGenerator';
import { initialLayoutConfig } from '../../lib/workflow/workflowReducer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (!('arrayBuffer' in Blob.prototype)) {
  Object.defineProperty(Blob.prototype, 'arrayBuffer', {
    value(this: Blob) {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as ArrayBuffer);
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(this);
      });
    },
  });
}

const params = ParameterGenerator.getPresetParameters('AUTO_ADAPTIVE');
const files = (n: number): UploadedPdfItem[] =>
  Array.from({ length: n }, (_, i) => ({ id: `f${i}`, file: new File(['x'], `f${i}.pdf`), name: `Lecture ${i + 1}.pdf`, sizeMB: '0.1', arrayBuffer: new ArrayBuffer(4) }));

const item = (i: number, over: Partial<BatchItem> = {}): BatchItem => ({
  id: `f${i}`, name: `Lecture ${i + 1}.pdf`, outputName: `Lecture ${i + 1}-PrintReady.pdf`, status: 'done', percent: 100, pages: 3, inkSavedPct: 70,
  blob: new Blob([`pdf-${i}`], { type: 'application/pdf' }), ...over,
});

let root: Root;
let host: HTMLElement;
const text = () => host.textContent ?? '';
const btn = (t: string) => [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(t) || b.getAttribute('aria-label')?.includes(t));
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };

async function render(props: Partial<React.ComponentProps<typeof BatchProcessPanel>> & { items: UploadedPdfItem[] }) {
  await act(async () => {
    root.render(createElement(BatchProcessPanel, { params, layout: initialLayoutConfig, disabled: false, onRunningChange: () => undefined, ...props }));
  });
}

beforeEach(() => {
  downloadBlob.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('BatchProcessPanel', () => {
  it('is hidden for fewer than 2 files (a single file uses the normal flow)', async () => {
    await render({ items: files(1) });
    expect(host.innerHTML).toBe('');
  });

  it('is collapsed by default and states the trade-off honestly', async () => {
    await render({ items: files(3) });
    expect((host.querySelector('details') as HTMLDetailsElement).open).toBe(false);
    expect(text()).toContain('no page-by-page review');
    expect(text()).toContain('nothing is uploaded');
    expect(btn('Process 3 files separately')).toBeTruthy();
  });

  it('start is disabled while the normal workflow is busy', async () => {
    await render({ items: files(2), disabled: true });
    expect((btn('Process 2 files separately') as HTMLButtonElement).disabled).toBe(true);
  });

  it('runs with the current settings, blocks the workflow while running, then offers downloads', async () => {
    const onRunningChange = vi.fn();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const runBatchImpl = vi.fn(async (opts: RunBatchOptions) => {
      opts.onUpdate([item(0, { status: 'processing', percent: 40, blob: undefined }), item(1, { status: 'waiting', percent: 0, blob: undefined })]);
      await gate;
      return [item(0), item(1)];
    });
    const items = files(2);
    await render({ items, runBatchImpl, onRunningChange });
    await act(async () => { btn('Process 2 files separately')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // while running: engine blocked, progress visible, Cancel offered, start hidden
    expect(onRunningChange).toHaveBeenLastCalledWith(true);
    expect(text()).toContain('40%');
    expect(text()).toContain('Processing… 0 of 2 done');
    expect(btn('Cancel')).toBeTruthy();
    expect(btn('Process 2 files separately')).toBeUndefined();

    // the runner got this panel's inputs + settings
    const opts = runBatchImpl.mock.calls[0][0];
    expect(opts.inputs.map((i) => i.name)).toEqual(['Lecture 1.pdf', 'Lecture 2.pdf']);
    expect(opts.params).toBe(params);
    expect(opts.layout).toBe(initialLayoutConfig);

    await act(async () => { release(); });
    await settle();
    expect(onRunningChange).toHaveBeenLastCalledWith(false);
    expect(text()).toContain('2 of 2 done');
    expect(text()).toContain('~70% less ink');
    expect(btn('Download all (2 PDFs, ZIP)')).toBeTruthy();
  });

  it('downloads a single result under its own name', async () => {
    await render({ items: files(2), runBatchImpl: async () => [item(0), item(1)] });
    await act(async () => { btn('Process 2 files separately')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    await act(async () => { btn('Download Lecture 2-PrintReady.pdf')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(downloadBlob.mock.calls[0][1]).toBe('Lecture 2-PrintReady.pdf');
  });

  it('ZIP contains exactly the finished files (failed/cancelled are left out) with unique names', async () => {
    // failed/cancelled rows deliberately still carry a blob: the panel must filter on status itself, not trust the runner
    const stale = new Blob(['stale'], { type: 'application/pdf' });
    const results = [item(0), item(1, { status: 'failed', blob: stale, error: 'Could not process this file.' }), item(2), item(3, { status: 'cancelled', blob: stale })];
    await render({ items: files(4), runBatchImpl: async () => results });
    await act(async () => { btn('Process 4 files separately')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(text()).toContain('2 of 4 done, 1 failed');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not process');
    await act(async () => { btn('Download all (2 PDFs, ZIP)')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    const [zip, name] = downloadBlob.mock.calls[0] as [Blob, string];
    expect(name).toBe('Batch-PrintReady.zip');
    const bytes = new Uint8Array(await zip.arrayBuffer());
    const asText = new TextDecoder('latin1').decode(bytes);
    expect(asText).toContain('Lecture 1-PrintReady.pdf');
    expect(asText).toContain('Lecture 3-PrintReady.pdf');
    expect(asText).not.toContain('Lecture 2-PrintReady.pdf');
    expect(asText).not.toContain('Lecture 4-PrintReady.pdf');
    expect(bytes.slice(0, 4)).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04])); // "PK" local file header
  });

  it('Cancel aborts the run via the signal', async () => {
    let signal: AbortSignal | undefined;
    const runBatchImpl = vi.fn(async (opts: RunBatchOptions) => {
      signal = opts.signal;
      await new Promise<void>((resolve) => opts.signal!.addEventListener('abort', () => resolve()));
      return [item(0, { status: 'cancelled', blob: undefined }), item(1, { status: 'cancelled', blob: undefined })];
    });
    await render({ items: files(2), runBatchImpl });
    await act(async () => { btn('Process 2 files separately')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { btn('Cancel')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(signal?.aborted).toBe(true);
    expect(text()).toContain('0 of 2 done');
    expect(btn('Download all')).toBeUndefined(); // nothing finished, nothing to zip
  });

  it('leaving the screen mid-run aborts it and unblocks the workflow', async () => {
    const onRunningChange = vi.fn();
    let signal: AbortSignal | undefined;
    const runBatchImpl = vi.fn(async (opts: RunBatchOptions) => { signal = opts.signal; await new Promise(() => undefined); return []; });
    await render({ items: files(2), runBatchImpl, onRunningChange });
    await act(async () => { btn('Process 2 files separately')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => root.unmount());
    expect(signal?.aborted).toBe(true);
    expect(onRunningChange).toHaveBeenLastCalledWith(false);
    root = createRoot(host); // so afterEach can unmount cleanly
  });
});
