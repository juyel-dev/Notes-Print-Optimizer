'use client';

import { useState } from 'react';

/** January 2027 special: how many sheets a set of slides really needs. */
export function PaperMission() {
  const [slides, setSlides] = useState(240);
  const [per, setPer] = useState(4);
  const [both, setBoth] = useState(true);
  const sheets = Math.ceil(slides / (per * (both ? 2 : 1)));
  const chip = (on: boolean) =>
    `min-h-11 border-[3px] border-black px-4 font-bold ${on ? 'bg-black text-white' : 'bg-white text-black'}`;

  return (
    <section aria-labelledby="mission" className="border-[3px] border-black bg-[#7ef0b2] p-5 shadow-[8px_8px_0_#000] md:p-8">
      <h2 id="mission" className="text-3xl font-black md:text-5xl" style={{ fontFamily: 'var(--font-display)' }}>
        January paper mission
      </h2>
      <p className="mt-2 max-w-xl font-medium">Exam season is close. Count your sheets before you walk to the print shop.</p>
      <div className="mt-6 grid gap-6 md:grid-cols-[1.4fr_1fr]">
        <div className="flex min-w-0 flex-col gap-4">
          <label className="font-bold">
            Slides to print: {slides}
            <input type="range" min={20} max={1000} step={10} value={slides} onChange={(e) => setSlides(+e.target.value)} className="mt-2 w-full accent-black" />
          </label>
          <div role="group" aria-label="Slides on each side" className="flex flex-wrap gap-2">
            {[1, 2, 4, 6, 8, 16].map((n) => (
              <button key={n} type="button" aria-pressed={per === n} onClick={() => setPer(n)} className={chip(per === n)}>{n}-up</button>
            ))}
          </div>
          <button type="button" aria-pressed={both} onClick={() => setBoth(!both)} className={`self-start ${chip(both)}`}>
            Both sides: {both ? 'on' : 'off'}
          </button>
        </div>
        <output aria-live="polite" className="block rotate-2 border-[3px] border-black bg-white p-5 text-center shadow-[6px_6px_0_#000]">
          <span className="block text-7xl font-black" style={{ fontFamily: 'var(--font-display)' }}>{sheets}</span>
          <span className="block font-bold">{sheets === 1 ? 'sheet' : 'sheets'} of paper</span>
          <span className="mt-3 block border-t-[3px] border-black pt-3 font-medium">
            {slides - sheets} fewer than one slide per sheet
          </span>
        </output>
      </div>
    </section>
  );
}
