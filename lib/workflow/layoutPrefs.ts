import type { LayoutConfig } from '../optimizer/types';

/** The layout fields that are the user's standing choices (as opposed to per-document ones like headerTitle). */
export type LayoutPrefs = Pick<
  LayoutConfig,
  'gridFormat' | 'paperSize' | 'orientation' | 'outerMarginMm' | 'innerMarginMm' | 'showSlideBorders' | 'showPageNumbers'
>;

export function pickLayoutPrefs(layout: LayoutConfig): LayoutPrefs {
  return {
    gridFormat: layout.gridFormat,
    paperSize: layout.paperSize,
    orientation: layout.orientation,
    outerMarginMm: { ...layout.outerMarginMm },
    innerMarginMm: layout.innerMarginMm,
    showSlideBorders: layout.showSlideBorders,
    showPageNumbers: layout.showPageNumbers,
  };
}
