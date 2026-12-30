import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PDFDocument } from 'pdf-lib';

const downloadBlob = vi.fn();
vi.mock('../../lib/services/ExportService', () => ({ ExportService: { downloadBlob: (...a: unknown[]) => downloadBlob(...a) } }));

import { DuplexPrintHelper } from '../../components/print/DuplexPrintHelper';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom's Blob has no arrayBuffer(); real browsers do. Read through a FileReader so the component runs unchanged.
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

async function pdfBlob(pages: number): Promise<Blob> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([100 + 3 * i, 200]);
  return new Blob([(await doc.save()) as unknown as BlobPart], { type: 'application/pdf' });
}

async function pagesOf(blob: Blob): Promise<number[]> {
  const doc = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
  return doc.getPages().map((p) => (p.getWidth() - 100) / 3);
}

let root: Root;
let host: HTMLElement;
const text = () => host.textContent ?? '';
const buttons = () => [...host.querySelectorAll('button')];
const byText = (t: string) => buttons().find((b) => (b.textContent ?? '').includes(t))!;

async function render(pdf: Blob, sheets: number) {
  await act(async () => { root.render(createElement(DuplexPrintHelper, { pdf, baseName: 'Notes-PrintReady', sheets })); });
}
async function click(el: Element) {
  await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  // let the async split finish
  for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
}

beforeEach(() => {
  downloadBlob.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('DuplexPrintHelper', () => {
  it('renders nothing for a single sheet (nothing to flip)', async () => {
    await render(await pdfBlob(1), 1);
    expect(host.innerHTML).toBe('');
  });

  it('is collapsed by default so it never blocks the normal download', async () => {
    await render(await pdfBlob(4), 4);
    const details = host.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(text()).toContain('Printer without double-sided printing?');
  });

  it('front sides: downloads sheets 1,3,5 under a name that sorts first', async () => {
    await render(await pdfBlob(5), 5);
    await click(byText('Front sides'));
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string];
    expect(name).toBe('Notes-PrintReady-1-front-sides.pdf');
    expect(await pagesOf(blob)).toEqual([0, 2, 4]);
  });

  it('back sides: reversed, with the blank page first for an odd count', async () => {
    await render(await pdfBlob(5), 5);
    await click(byText('Back sides'));
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string];
    expect(name).toBe('Notes-PrintReady-2-back-sides-reversed.pdf');
    expect(await pagesOf(blob)).toEqual([4, 3, 1]); // page 0 is the blank, sized like the last page (width 112 -> id 4)
  });

  it('offers the normal-order variant for printers that stack face-up', async () => {
    await render(await pdfBlob(4), 4);
    await click(byText('back sides in normal order'));
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string];
    expect(name).toBe('Notes-PrintReady-2-back-sides.pdf');
    expect(await pagesOf(blob)).toEqual([1, 3]);
  });

  it('mentions the blank page only when the sheet count is odd', async () => {
    await render(await pdfBlob(5), 5);
    expect(text()).toContain('One blank page is added');
    await render(await pdfBlob(4), 4);
    expect(text()).not.toContain('One blank page is added');
  });

  it('a broken PDF shows an error, downloads nothing, and the buttons work again', async () => {
    await render(new Blob(['not a pdf'], { type: 'application/pdf' }), 4);
    await click(byText('Front sides'));
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not prepare');
    expect(byText('Front sides').disabled).toBe(false);
  });
});
