import Link from 'next/link';
import { RecentToolsChip } from '@/components/RecentToolsChip';
import { PaperMission } from '@/components/landing-parts/PaperMission';
import { TOOL_REGISTRY, toolHref } from '@/lib/tools/registry';

/** Neo-brutalism, January 2027. */
const card = 'border-[3px] border-black shadow-[6px_6px_0_#000]';
const press =
  'transition-transform hover:-translate-y-1 active:translate-x-1 active:translate-y-1 active:shadow-none motion-reduce:transform-none focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-[#5b7fff]';
const display = { fontFamily: 'var(--font-display)' };
const tints = ['bg-white', 'bg-[#ffd600]', 'bg-[#ff9ec0]', 'bg-[#7ef0b2]', 'bg-[#a9bbff]'];

const STEPS = [
  ['Add your files', 'Pick the dark lecture PDFs or photos.'],
  ['Whiten and arrange', 'Dark pages turn white. Choose slides per sheet.'],
  ['Download and print', 'Take one clean PDF to the printer.'],
];
const FAQS = [
  ['Is it free?', 'Yes. No account needed.'],
  ['Do my files leave my device?', 'No. Everything is processed in your browser.'],
  ['Does it work on a phone?', 'Yes, and you can install it like an app.'],
];

export default function NeoJanuaryLanding() {
  return (
    <div className="flex w-full min-w-0 flex-col gap-10 bg-[#fffdf3] p-3 pb-10 text-black sm:p-6 md:gap-16">
      <section className={`${card} bg-[#ffd600] p-5 md:p-10`}>
        <div className="grid items-center gap-8 md:grid-cols-[1.3fr_1fr]">
          <div className="min-w-0">
            <h1 className="text-5xl font-black leading-[0.95] tracking-tight sm:text-7xl" style={display}>
              New year. White pages. Less ink.
            </h1>
            <p className="mt-4 max-w-md text-lg font-medium">
              Turn dark lecture slides into print-ready notes, right on your device.
            </p>
            <div className="mt-6 flex flex-wrap gap-4">
              <Link href={toolHref('dark-print')} prefetch={false} className={`${card} ${press} inline-flex min-h-12 items-center bg-black px-5 font-bold text-white`}>
                Whiten a dark PDF
              </Link>
              <a href="#tools" className={`${card} ${press} inline-flex min-h-12 items-center bg-white px-5 font-bold`}>
                Browse all tools
              </a>
            </div>
          </div>
          <div aria-hidden="true" className="relative mx-auto h-64 w-full max-w-72">
            <div className={`${card} absolute left-0 top-0 h-52 w-40 -rotate-6 bg-[#111827] p-4`}>
              {[70, 100, 85, 95, 60].map((w) => <div key={w} className="mb-4 h-2 bg-white" style={{ width: `${w}%` }} />)}
            </div>
            <div className={`${card} absolute bottom-0 right-0 h-52 w-40 rotate-3 bg-white p-4`}>
              {[70, 100, 85, 95, 60].map((w) => <div key={w} className="mb-4 h-2 bg-black" style={{ width: `${w}%` }} />)}
            </div>
            <span className={`${card} absolute -top-2 right-0 flex h-20 w-20 rotate-12 items-center justify-center rounded-full bg-[#ff5c8a] text-2xl font-black`} style={display}>2027</span>
          </div>
        </div>
      </section>

      <RecentToolsChip />
      <PaperMission />

      <section id="tools" aria-labelledby="neo-tools" className="scroll-mt-24">
        <h2 id="neo-tools" className="mb-5 text-3xl font-black md:text-5xl" style={display}>All {TOOL_REGISTRY.length} tools</h2>
        <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {TOOL_REGISTRY.map((t, i) => (
            <li key={t.slug} className={i === 0 ? 'col-span-2' : 'min-w-0'}>
              <Link href={toolHref(t.id)} prefetch={false} className={`${card} ${press} ${tints[i % tints.length]} flex h-full min-h-32 flex-col justify-between gap-4 p-4`}>
                <t.icon className="h-8 w-8" strokeWidth={2.5} aria-hidden="true" />
                <span className="break-words text-lg font-black leading-tight">{t.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <ol className="grid gap-5 md:grid-cols-3">
        {STEPS.map(([h, p], i) => (
          <li key={h} className={`${card} bg-white p-5`}>
            <span className="text-5xl font-black text-[#3654d9]" style={display}>{i + 1}</span>
            <h3 className="mt-2 text-xl font-black">{h}</h3>
            <p className="font-medium">{p}</p>
          </li>
        ))}
      </ol>

      <section aria-label="Questions" className="flex flex-col gap-4">
        {FAQS.map(([q, a]) => (
          <details key={q} className={`${card} bg-white p-4`}>
            <summary className="cursor-pointer font-black">{q}</summary>
            <p className="mt-2 font-medium">{a}</p>
          </details>
        ))}
      </section>
    </div>
  );
}
