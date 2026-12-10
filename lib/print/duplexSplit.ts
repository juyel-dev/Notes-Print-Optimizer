/**
 * Manual double-sided printing for printers WITHOUT a duplex unit (most home printers):
 * print the front sides first, reload the paper, then print the back sides.
 *
 * The PDF being split is the final sheet PDF: sheet 1 = page 1. Sheets 1,3,5... are "front" sides and
 * 2,4,6... are their backs (every sheet already carries N slides, so this halves the PAPER again).
 *
 * Two passes only line up if both passes have the same number of pages. With an odd sheet count the last
 * front side has no back, so the back pass gets one blank page, in the position that keeps the stack in step:
 *   5 sheets -> front: 1,3,5   back (reversed): BLANK,4,2   back (normal order): 2,4,BLANK
 */

/** Marker for the inserted blank page in a plan. */
export const BLANK = -1;

export type DuplexPart = 'front' | 'back-reversed' | 'back';

export interface DuplexPlan {
  /** Zero-based source page indices (BLANK = insert a blank page), in the order they are printed. */
  front: number[];
  backReversed: number[];
  back: number[];
}

export function planDuplex(totalPages: number): DuplexPlan {
  if (!Number.isInteger(totalPages) || totalPages < 0) throw new RangeError(`Invalid page count: ${totalPages}`);
  const front: number[] = [];
  const back: number[] = [];
  for (let i = 0; i < totalPages; i += 2) front.push(i);
  for (let i = 1; i < totalPages; i += 2) back.push(i);
  if (totalPages % 2 === 1) back.push(BLANK); // pad so both passes have the same number of pages
  return { front, back, backReversed: [...back].reverse() };
}

/** Whether splitting makes sense at all: one sheet has nothing to flip. */
export const canDuplex = (totalPages: number): boolean => totalPages >= 2;

export function duplexFileName(baseName: string, part: DuplexPart): string {
  const suffix = part === 'front' ? '1-front-sides' : part === 'back-reversed' ? '2-back-sides-reversed' : '2-back-sides';
  return `${baseName}-${suffix}.pdf`;
}

/**
 * Builds one pass as a new PDF. Pages are copied (not re-rendered) so quality is untouched; the inserted
 * blank page takes the size of the last source page.
 */
export async function buildDuplexPart(pdfBytes: Uint8Array, part: DuplexPart): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  const src = await PDFDocument.load(pdfBytes);
  const total = src.getPageCount();
  if (!canDuplex(total)) throw new RangeError('Need at least 2 sheets to print double-sided.');
  const plan = planDuplex(total);
  const order = part === 'front' ? plan.front : part === 'back' ? plan.back : plan.backReversed;

  const out = await PDFDocument.create();
  const realIndices = order.filter((i) => i !== BLANK);
  const copied = await out.copyPages(src, realIndices);
  const { width, height } = src.getPage(total - 1).getSize();
  let next = 0;
  for (const i of order) {
    if (i === BLANK) out.addPage([width, height]);
    else out.addPage(copied[next++]);
  }
  return out.save({ useObjectStreams: false });
}
