// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { PDFDocument, degrees } from 'pdf-lib';
import { BLANK, buildDuplexPart, canDuplex, duplexFileName, planDuplex } from '../../lib/print/duplexSplit';

describe('planDuplex', () => {
  it.each([
    [0, [], [], []],
    [1, [0], [BLANK], [BLANK]],
    [2, [0], [1], [1]],
    [3, [0, 2], [1, BLANK], [BLANK, 1]],
    [4, [0, 2], [1, 3], [3, 1]],
    [5, [0, 2, 4], [1, 3, BLANK], [BLANK, 3, 1]],
    [6, [0, 2, 4], [1, 3, 5], [5, 3, 1]],
  ])('%s sheets', (total, front, back, backReversed) => {
    const plan = planDuplex(total);
    expect(plan.front).toEqual(front);
    expect(plan.back).toEqual(back);
    expect(plan.backReversed).toEqual(backReversed);
  });

  it('holds for every page count from 0 to 40', () => {
    for (let total = 0; total <= 40; total++) {
      const { front, back, backReversed } = planDuplex(total);
      // both passes have the same length, so the paper stays in step
      expect(back.length, `total=${total}`).toBe(front.length);
      // every real page is printed exactly once
      const real = [...front, ...back].filter((i) => i !== BLANK).sort((a, b) => a - b);
      expect(real, `total=${total}`).toEqual(Array.from({ length: total }, (_, i) => i));
      // a blank is added iff the count is odd, and only once
      expect(back.filter((i) => i === BLANK).length).toBe(total % 2);
      // the back of the sheet that carries page i is page i+1 (or blank for the last odd page)
      front.forEach((f, k) => expect(back[k] === BLANK ? f + 1 >= total : back[k] === f + 1, `total=${total} k=${k}`).toBe(true));
      // reversed order is exactly the reverse
      expect(backReversed).toEqual([...back].reverse());
      // front pass is in normal ascending order
      expect([...front].sort((a, b) => a - b)).toEqual(front);
    }
  });

  it('rejects an invalid count', () => {
    expect(() => planDuplex(-1)).toThrow(RangeError);
    expect(() => planDuplex(2.5)).toThrow(RangeError);
  });

  it('canDuplex needs two sheets or more', () => {
    expect([0, 1, 2, 3].map(canDuplex)).toEqual([false, false, true, true]);
  });

  it('names the files so they sort in printing order', () => {
    expect(duplexFileName('Notes-PrintReady', 'front')).toBe('Notes-PrintReady-1-front-sides.pdf');
    expect(duplexFileName('Notes-PrintReady', 'back-reversed')).toBe('Notes-PrintReady-2-back-sides-reversed.pdf');
    expect(duplexFileName('Notes-PrintReady', 'back')).toBe('Notes-PrintReady-2-back-sides.pdf');
  });
});

/** A PDF whose page i is identifiable: width 100+3i, height 200, rotation cycles through 0/90/180/270. */
async function makePdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([100 + 3 * i, 200]);
    page.setRotation(degrees((i % 4) * 90));
    page.drawText(`P${i}`, { x: 10, y: 100 });
  }
  return doc.save();
}

const idOf = (w: number) => (w - 100) / 3;

async function read(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => ({ w: p.getWidth(), h: p.getHeight(), rot: p.getRotation().angle }));
}

describe('buildDuplexPart (real pdf-lib)', () => {
  it('splits 5 sheets into front 1,3,5 and back BLANK,4,2 (reversed) / 2,4,BLANK (normal)', async () => {
    const pdf = await makePdf(5);
    const front = await read(await buildDuplexPart(pdf, 'front'));
    expect(front.map((p) => idOf(p.w))).toEqual([0, 2, 4]);

    const rev = await read(await buildDuplexPart(pdf, 'back-reversed'));
    expect(rev).toHaveLength(3);
    // blank first, sized like the last source page
    expect(rev[0]).toMatchObject({ w: 100 + 3 * 4, h: 200 });
    expect(rev.slice(1).map((p) => idOf(p.w))).toEqual([3, 1]);

    const normal = await read(await buildDuplexPart(pdf, 'back'));
    expect(normal.slice(0, 2).map((p) => idOf(p.w))).toEqual([1, 3]);
    expect(normal[2]).toMatchObject({ w: 112, h: 200 });
  });

  it('an even count needs no blank page', async () => {
    const pdf = await makePdf(4);
    expect((await read(await buildDuplexPart(pdf, 'front'))).map((p) => idOf(p.w))).toEqual([0, 2]);
    expect((await read(await buildDuplexPart(pdf, 'back-reversed'))).map((p) => idOf(p.w))).toEqual([3, 1]);
  });

  it('copies pages untouched: size and rotation survive', async () => {
    const pdf = await makePdf(6);
    const src = await read(pdf);
    const front = await read(await buildDuplexPart(pdf, 'front'));
    [0, 2, 4].forEach((srcIdx, k) => expect(front[k]).toEqual(src[srcIdx]));
    const back = await read(await buildDuplexPart(pdf, 'back-reversed'));
    [5, 3, 1].forEach((srcIdx, k) => expect(back[k]).toEqual(src[srcIdx]));
  });

  it('page count adds up to the source (+1 blank when odd)', async () => {
    for (const n of [2, 3, 7, 10, 11]) {
      const pdf = await makePdf(n);
      const f = (await read(await buildDuplexPart(pdf, 'front'))).length;
      const b = (await read(await buildDuplexPart(pdf, 'back-reversed'))).length;
      expect(f + b, `n=${n}`).toBe(n + (n % 2));
      expect(f).toBe(b);
    }
  });

  it('refuses a single sheet and bad input instead of producing a wrong file', async () => {
    await expect(buildDuplexPart(await makePdf(1), 'front')).rejects.toThrow(RangeError);
    await expect(buildDuplexPart(new Uint8Array([1, 2, 3]), 'front')).rejects.toThrow();
  });

  it('does not modify the source bytes', async () => {
    const pdf = await makePdf(5);
    const copy = Uint8Array.from(pdf);
    await buildDuplexPart(pdf, 'back-reversed');
    expect(pdf).toEqual(copy);
  });
});
