/**
 * Single definition of "ink saved" for every place the app shows it (page slider badge, optimize-step
 * summary, export metrics, feedback payload).
 *
 * It is the RELATIVE drop in foreground coverage: (before - after) / before. Coverage is the share of
 * sampled pixels that are not white (see lib/kernels/inkCoverage.ts), so this is an estimate of printed
 * area saved, NOT a measurement of physical ink or toner.
 *
 * Why relative: the page slider used to show the difference in percentage POINTS (85% -> 10% = "75%")
 * while the summary showed the relative drop (88%). Same page, two numbers. Points also understate light
 * pages: 8% -> 4% coverage is half the ink, but "4%" reads as almost nothing.
 */

export const INK_SAVED_TOOLTIP =
  'Estimated drop in printed area (share of non-white pixels). Not a measurement of real ink or toner.';

/** Relative reduction as a whole percent (0..100), or null when it cannot be computed (no "before" ink). */
export function inkReductionPct(before: number, after: number): number | null {
  if (!Number.isFinite(before) || !Number.isFinite(after) || before <= 0) return null;
  const pct = Math.round(((before - after) / before) * 100);
  return Math.min(100, Math.max(0, pct));
}

interface PageInk {
  pageIndex: number;
  inkCoverageBeforePct: number;
  inkCoverageAfterPct: number;
}

/**
 * Document level: relative drop of the AVERAGE coverage across the given pages. Pages pinned to their
 * original save nothing (their "after" is their "before"). Null when there is nothing to measure.
 */
export function documentInkReductionPct(
  pages: readonly PageInk[],
  keepOriginalPages?: ReadonlySet<number>,
): number | null {
  if (pages.length === 0) return null;
  const avgBefore = pages.reduce((sum, p) => sum + p.inkCoverageBeforePct, 0) / pages.length;
  const avgAfter =
    pages.reduce((sum, p) => sum + (keepOriginalPages?.has(p.pageIndex) ? p.inkCoverageBeforePct : p.inkCoverageAfterPct), 0) /
    pages.length;
  return inkReductionPct(avgBefore, avgAfter);
}
