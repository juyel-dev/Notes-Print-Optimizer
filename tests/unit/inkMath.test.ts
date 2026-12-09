import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { inkReductionPct, documentInkReductionPct, INK_SAVED_TOOLTIP } from '../../lib/optimizer/inkMath';

describe('inkReductionPct (relative drop in coverage)', () => {
  it.each([
    [85, 10, 88], // dark slide -> mostly white: the headline case
    [8, 4, 50], // light notes: half the ink, not "4%"
    [3, 2, 33],
    [100, 0, 100],
    [10, 10, 0],
    [10, 12, 0], // processing never reports a negative saving
    [0.1, 0.05, 50],
  ])('before %s%% -> after %s%% = %s%% less ink', (before, after, expected) => {
    expect(inkReductionPct(before, after)).toBe(expected);
  });

  it.each([[0, 0], [0, 5], [-1, 0], [Number.NaN, 1], [10, Number.NaN], [Infinity, 1]])(
    'returns null (nothing to measure) for before=%s after=%s',
    (before, after) => {
      expect(inkReductionPct(before, after)).toBeNull();
    },
  );
});

describe('documentInkReductionPct', () => {
  const page = (pageIndex: number, before: number, after: number) => ({ pageIndex, inkCoverageBeforePct: before, inkCoverageAfterPct: after });

  it('returns null for no pages', () => {
    expect(documentInkReductionPct([])).toBeNull();
  });

  it('is the relative drop of the AVERAGE coverage, not the average of per-page drops', () => {
    // avg before 55, avg after 7.5 -> 86%. (Average of per-page drops would be (88+50)/2 = 69%.)
    expect(documentInkReductionPct([page(0, 85, 10), page(1, 25, 5)])).toBe(Math.round(((55 - 7.5) / 55) * 100));
  });

  it('a pinned-original page saves nothing', () => {
    const pages = [page(0, 80, 10), page(1, 80, 10)];
    expect(documentInkReductionPct(pages)).toBe(88);
    expect(documentInkReductionPct(pages, new Set([1]))).toBe(44); // avg before 80, avg after (10+80)/2 = 45
    expect(documentInkReductionPct(pages, new Set([0, 1]))).toBe(0);
  });

  it('a single page gives the same number as the page badge (the old slider/summary mismatch)', () => {
    const p = page(0, 85, 10);
    expect(documentInkReductionPct([p])).toBe(inkReductionPct(p.inkCoverageBeforePct, p.inkCoverageAfterPct));
    expect(inkReductionPct(85, 10)).not.toBe(Math.round(85 - 10)); // the old percentage-points figure (75)
  });
});

describe('BeforeAfterSlider ink badge', () => {
  vi.mock('../../lib/optimizer/pdfExporter', () => ({
    PdfExporter: {
      loadOptimizedImageData: () => Promise.reject(new Error('no canvas in test')),
      loadOriginalImageData: () => Promise.reject(new Error('no canvas in test')),
    },
  }));
  vi.mock('../../lib/optimizer/memoryManager', () => ({ memoryManager: { registerBlobUrl: () => undefined, revokeBlobUrl: () => undefined } }));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  let root: Root | null = null;
  let host: HTMLElement | null = null;
  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    host?.remove();
    root = null;
  });

  async function renderBadge(before: number, after: number): Promise<string> {
    const { BeforeAfterSlider } = await import('../../components/BeforeAfterSlider');
    const page = {
      pageIndex: 0,
      inkCoverageBeforePct: before,
      inkCoverageAfterPct: after,
      profile: { classification: 'DARK_SLIDES' },
      parameters: {},
    } as unknown as Parameters<typeof BeforeAfterSlider>[0]['page'];
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warns = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await act(async () => { root!.render(createElement(BeforeAfterSlider, { page })); });
    await act(async () => { await Promise.resolve(); });
    errors.mockRestore(); warns.mockRestore();
    return host.textContent ?? '';
  }

  it('shows the relative figure with a tooltip, matching the summary (88%, not 75%)', async () => {
    const text = await renderBadge(85, 10);
    expect(text).toContain('~88% less ink');
    expect(text).not.toContain('~75%');
    expect(host!.querySelector(`[title="${INK_SAVED_TOOLTIP}"]`)).not.toBeNull();
  });

  it('shows half for a light page that went 8% -> 4% (the old badge said 4%)', async () => {
    expect(await renderBadge(8, 4)).toContain('~50% less ink');
  });

  it('hides the badge instead of showing "~0%" when the page had no ink to begin with', async () => {
    const text = await renderBadge(0, 0);
    expect(text).not.toContain('less ink');
  });
});
