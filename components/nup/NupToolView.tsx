'use client';

import { DuplexPrintHelper } from '@/components/print/DuplexPrintHelper';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  FileCheck2,
  FileText,
  Grid2x2Check,
  Loader2,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { planSmartOrder } from '@/lib/rearrange';
import { FileSequencePanel } from '@/components/FileSequencePanel';
import {
  NUP_FORMATS,
  fmtBytes,
  nupGrid,
  planSheet,
  totalSheetsFor,
  type NupFormat,
  type NupOptions,
  type NupOrientation,
  type NupPaper,
} from '@/lib/nup/nupLayout';
import { buildNup, buildOriginalPassthrough, loadNupDeps, mergeBytes, type BuildResult } from '@/lib/nup/nupService';
import { NupLivePreview } from './NupLivePreview';

export interface NupToolViewProps {
  onBack: () => void;
}

type Step = 'upload' | 'layout' | 'done';

interface Uploaded {
  id: string;
  /** File name — doubles as the Smart Arrange series key. */
  name: string;
  bytes: Uint8Array;
  pages: number;
  size: number;
}

const PAPER_MM = { A4: [210, 297], LETTER: [216, 279], LEGAL: [216, 356] } as const;


/**
 * N-up — production flow.
 * Upload (Smart Arrange series detection like Tool-1) → Layout with a live
 * geometry diagram plus hold-to-see REAL page rendering → vector export.
 * pdf-lib and pdf.js both load lazily, on first real use.
 */
export const NupToolView: React.FC<NupToolViewProps> = ({ onBack }) => {
  const [step, setStep] = useState<Step>('upload');
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mergedBytes, setMergedBytes] = useState<Uint8Array | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [format, setFormat] = useState<NupFormat>('2x2');
  const [paper, setPaper] = useState<NupPaper>('A4');
  const [orientation, setOrientation] = useState<NupOrientation>('PORTRAIT');
  const [outerMm, setOuterMm] = useState(5);
  const [innerMm, setInnerMm] = useState(3);
  const [borders, setBorders] = useState(true);
  const [numbers, setNumbers] = useState(true);
  // "Same as original" — skip the N-up grid, hand merged pages back untouched.
  const [sameAsOriginal, setSameAsOriginal] = useState(false);
  const [result, setResult] = useState<BuildResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const opts: NupOptions = useMemo(
    () => ({ format, paper, orientation, margins: { outer: outerMm, inner: innerMm }, borders, numbers }),
    [format, paper, orientation, outerMm, innerMm, borders, numbers],
  );
  const previewOpts: NupOptions = useMemo(
    () => (sameAsOriginal ? { ...opts, format: '1x1', borders: false, numbers: false } : opts),
    [sameAsOriginal, opts],
  );
  const grid = useMemo(() => nupGrid(format, orientation), [format, orientation]);
  const perSheet = grid.cols * grid.rows;
  const totalSheets = useMemo(() => (totalPages ? totalSheetsFor(totalPages, perSheet) : 0), [totalPages, perSheet]);

  // Warm the deps only when the user commits to the tool (first Continue).
  // Cheap enough here, but keeps upload typing instant even on cold devices.
  useEffect(() => {
    if (step === 'layout') void loadNupDeps();
  }, [step]);

  const addFiles = async (list: FileList | File[]) => {
    setError(null);
    const arr = Array.from(list).filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (!arr.length) {
      setError('Please choose PDF files.');
      return;
    }
    setBusy(true);
    setProgress('Reading…');
    const next: Uploaded[] = [];
    for (const file of arr) {
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        const { PDFDocument } = await loadNupDeps();
        const doc = await PDFDocument.load(buf.slice(), { ignoreEncryption: true });
        next.push({
          id: `${file.name}-${file.size}-${next.length}`,
          name: file.name,
          bytes: buf,
          pages: doc.getPageCount(),
          size: file.size,
        });
      } catch {
        setError(`Couldn't read "${file.name}" — is it a valid PDF?`);
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    setFiles((prev) => [...prev, ...next].slice(0, 30));
    setBusy(false);
    setProgress(null);
  };

  // --- sequence handlers mirroring Tool-1's FileSequencePanel contract ---
  const handleMove = (idx: number, direction: 'UP' | 'DOWN') =>
    setFiles((p) => {
      const t = direction === 'UP' ? idx - 1 : idx + 1;
      if (t < 0 || t >= p.length) return p;
      const c = [...p];
      [c[idx], c[t]] = [c[t], c[idx]];
      return c;
    });

  const handleRemove = (idx: number) => setFiles((p) => p.filter((_, i) => i !== idx));

  const handleReorder = (from: number, to: number) =>
    setFiles((p) => {
      if (from === to || from < 0 || to < 0 || from >= p.length || to >= p.length) return p;
      const c = [...p];
      const [moved] = c.splice(from, 1);
      c.splice(to, 0, moved);
      return c;
    });

  const handleSmartArrange = () =>
    setFiles((p) => {
      const plan = planSmartOrder(p); // Uploaded has id+name → RearrangeableItem
      return plan.changed ? plan.orderedItems : p;
    });

  const goLayout = async () => {
    if (!files.length) return;
    setBusy(true);
    setError(null);
    setProgress(files.length > 1 ? 'Merging…' : 'Preparing…');
    try {
      const { bytes, pages } = await mergeBytes(files);
      setMergedBytes(bytes);
      setTotalPages(pages);
      setStep('layout');
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Merge failed.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const generate = async () => {
    if (!mergedBytes) return;
    setBusy(true);
    setError(null);
    try {
      if (sameAsOriginal) {
        setResult(buildOriginalPassthrough(mergedBytes, totalPages));
        setStep('done');
        return;
      }
      const r = await buildNup(mergedBytes, opts, (d, t) => setProgress(`Building sheet ${d}/${t}…`));
      setResult(r);
      setStep('done');
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message.slice(0, 180) : 'N-up failed.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const reset = () => {
    setStep('upload');
    setFiles([]);
    setMergedBytes(null);
    setTotalPages(0);
    setResult(null);
    setError(null);
  };

  const download = () => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(result.blob);
    a.download = sameAsOriginal
      ? 'original-pages.pdf'
      : `n-up-${format}-${paper.toLowerCase()}-${orientation.toLowerCase()}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };

  const [pwMM, phMM] = PAPER_MM[paper];
  const panelItems = useMemo(
    () => files.map((f) => ({ id: f.id, name: f.name, sizeMB: (f.size / (1024 * 1024)).toFixed(2) })),
    [files],
  );

  return (
    <div className="flex flex-col gap-4 animate-slide-up">
      <header className="sticky top-0 z-30 -mx-4 flex items-center gap-3 border-b border-surface-2/70 bg-bg/90 px-4 py-3 backdrop-blur-md">
        <button type="button" onClick={onBack} aria-label="Back to tools"
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-elevated/60 bg-surface/80 text-ink transition active:scale-95">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="truncate text-[15px] font-bold text-ink">N-up PDF</h1>
          <p className="truncate text-[11px] text-ink-faint">
            {step === 'upload' && 'Upload → smart order → layout'}
            {step === 'layout' && `${totalPages} ${totalPages === 1 ? 'page' : 'pages'} → ${totalSheets} ${totalSheets === 1 ? 'sheet' : 'sheets'} · ${perSheet}/sheet`}
            {step === 'done' && `${result?.sheets} ${result?.sheets === 1 ? 'sheet' : 'sheets'} in ${((result?.ms ?? 0) / 1000).toFixed(1)}s`}
          </p>
        </div>
        <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-bold tabular-nums text-accent-soft">
          {step === 'upload' ? '1 · Files' : step === 'layout' ? '2 · Layout' : 'Done'}
        </span>
      </header>

      {/* ---------------- STEP 1: UPLOAD ---------------- */}
      {step === 'upload' && (
        <section aria-label="Upload PDFs" className="rounded-2xl border border-surface-2 bg-surface/90 p-3.5 shadow-lg sm:p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-ink">Your PDFs</span>
            {files.length > 0 && (
              <span className="rounded-full border border-elevated bg-surface-2/60 px-2 py-0.5 text-xs font-bold tabular-nums text-ink-muted">
                {files.length} file{files.length === 1 ? '' : 's'} · {files.reduce((s, f) => s + f.pages, 0)} pages
              </span>
            )}
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
            }}
            className="mt-3 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-elevated/70 bg-surface-2/40 px-4 py-8 text-center transition hover:border-primary/40 hover:bg-primary/5"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary-soft">
              <Upload className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-bold text-ink">Drop PDFs here or choose</p>
            <p className="max-w-[34ch] text-xs leading-relaxed text-ink-muted">One file goes straight to layout; several are merged in order first.</p>
            <button type="button" onClick={() => inputRef.current?.click()} disabled={busy}
              className="mt-1 inline-flex h-10 items-center gap-2 rounded-full bg-primary-strong px-5 text-sm font-bold text-white shadow-md hover:bg-primary-deep active:scale-[0.98] disabled:opacity-40">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileText className="h-4 w-4" aria-hidden="true" />}
              Choose PDFs
            </button>
            <input ref={inputRef} type="file" accept="application/pdf,.pdf" multiple className="hidden"
              onChange={(e) => {
                if (e.target.files) void addFiles(e.target.files);
                e.target.value = '';
              }} />
          </div>

          {files.length > 0 && (
            <>
              {/* Same Smart Arrange experience as Tool-1: series badge + drag & drop + one-tap arrange */}
              <div className="mt-3">
                <FileSequencePanel
                  items={panelItems}
                  isProcessing={busy}
                  onMoveItem={handleMove}
                  onRemoveItem={handleRemove}
                  onReorderItem={handleReorder}
                  onSmartArrange={handleSmartArrange}
                  maxHeightClass="max-h-[300px]"
                  compact
                />
              </div>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={goLayout} disabled={busy}
                  className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-primary-strong px-5 text-sm font-bold text-white shadow-md shadow-primary/20 hover:bg-primary-deep active:scale-[0.98] disabled:opacity-40">
                  {busy ? progress ?? 'Working…' : files.length === 1 ? 'Continue to layout' : `Merge ${files.length} & layout`}
                  {!busy && <Grid2x2Check className="h-4 w-4" aria-hidden="true" />}
                </button>
                <button type="button" onClick={reset} className="h-11 rounded-full border border-elevated bg-surface px-4 text-sm font-bold text-ink-muted hover:bg-surface-2">
                  Clear
                </button>
              </div>
            </>
          )}

          {error && <p role="alert" className="mt-3 rounded-xl border border-danger/30 bg-danger-faint/50 px-3 py-2 text-xs font-semibold text-danger">{error}</p>}
          <p className="mt-2 text-center text-[11px] text-ink-faint">100% on-device · nothing uploads · works offline</p>
        </section>
      )}

      {/* ---------------- STEP 2: LAYOUT ---------------- */}
      {step === 'layout' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px] lg:items-start">
          <section aria-label="Layout options" className="rounded-2xl border border-surface-2 bg-surface/90 p-3.5 shadow-lg sm:p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-ink">Pages per sheet</span>
              <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${
                sameAsOriginal
                  ? 'border-success-strong/40 bg-success-strong/15 text-success-soft'
                  : 'border-primary/30 bg-primary/10 text-primary-soft'
              }`}>
                {sameAsOriginal
                  ? `${totalPages} original page${totalPages === 1 ? '' : 's'} · no layout`
                  : `${totalPages} → ${totalSheets} sheet${totalSheets === 1 ? '' : 's'}`}
              </span>
            </div>
            <div className={`mt-2 grid grid-cols-3 gap-2 transition-opacity sm:grid-cols-5 ${sameAsOriginal ? 'pointer-events-none opacity-40 select-none' : ''}`} role="radiogroup" aria-label="N-up format" aria-disabled={sameAsOriginal}>
              {NUP_FORMATS.map((o) => (
                <button key={o.format} type="button" role="radio" aria-checked={format === o.format} onClick={() => setFormat(o.format)}
                  className={`flex flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-2.5 transition active:scale-[0.97] ${
                    format === o.format ? 'border-primary/50 bg-primary/15 text-primary-soft shadow-sm' : 'border-elevated/60 bg-surface-2/40 text-ink-muted hover:bg-elevated'
                  }`}>
                  <span className="text-sm font-extrabold">{o.label}</span>
                  <span className="text-2xs leading-none text-ink-faint">{o.sub}</span>
                </button>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
              <div role="group" aria-label="Paper size" className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-ink-muted">Paper</span>
                <div className="inline-flex rounded-full border border-elevated bg-surface-2/50 p-0.5">
                  {(['A4', 'LETTER', 'LEGAL'] as const).map((p) => (
                    <button key={p} type="button" onClick={() => setPaper(p)} aria-pressed={paper === p}
                      className={`h-8 rounded-full px-3.5 text-xs font-bold transition ${paper === p ? 'bg-primary-strong text-white shadow-sm' : 'text-ink-muted hover:text-ink'}`}>
                      {p === 'LETTER' ? 'Letter' : p === 'LEGAL' ? 'Legal' : 'A4'}
                    </button>
                  ))}
                </div>
              </div>
              <div role="group" aria-label="Orientation" className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-ink-muted">Orientation</span>
                <div className="inline-flex rounded-full border border-elevated bg-surface-2/50 p-0.5">
                  {(['PORTRAIT', 'LANDSCAPE'] as const).map((o) => (
                    <button key={o} type="button" onClick={() => setOrientation(o)} aria-pressed={orientation === o}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition ${orientation === o ? 'bg-primary-strong text-white shadow-sm' : 'text-ink-muted hover:text-ink'}`}>
                      <svg viewBox="0 0 10 14" className={`h-3.5 ${o === 'LANDSCAPE' ? 'w-4 rotate-90' : 'w-2.5'}`} aria-hidden="true">
                        <rect x={0.5} y={0.5} width={9} height={13} rx={1} className={orientation === o ? 'fill-white/90' : 'fill-current opacity-60'} />
                      </svg>
                      {o === 'PORTRAIT' ? 'Portrait' : 'Landscape'}
                    </button>
                  ))}
                </div>
              </div>
              <div role="group" aria-label="Output style" className="flex flex-col gap-1.5 sm:ml-auto">
                <span className="text-xs font-bold text-ink-muted">Output</span>
                <div className="inline-flex rounded-full border border-elevated bg-surface-2/50 p-0.5">
                  <button type="button" onClick={() => setSameAsOriginal((v) => !v)} aria-pressed={sameAsOriginal}
                    title="Skip the N-up grid — download every page exactly as it is"
                    className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition active:scale-[0.97] ${sameAsOriginal ? 'bg-success-strong text-white shadow-sm' : 'text-ink-muted hover:text-ink'}`}>
                    <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Same as original
                  </button>
                </div>
              </div>
            </div>

            <div className={`mt-4 grid grid-cols-2 gap-4 border-t border-surface-2 pt-3 transition-opacity ${sameAsOriginal ? 'pointer-events-none opacity-40 select-none' : ''}`} aria-disabled={sameAsOriginal}>
              <label className="block">
                <span className="flex items-center justify-between text-xs font-bold text-ink-muted">
                  Outer margin <span className="tabular-nums text-primary-soft">{outerMm} mm</span>
                </span>
                <input type="range" min={0} max={20} step={1} value={outerMm} onChange={(e) => setOuterMm(Number(e.target.value))}
                  aria-label="Outer margin in millimetres"
                  className="mt-2 w-full cursor-pointer appearance-none rounded-full bg-elevated py-1.5 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-primary-strong [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-primary-strong" />
              </label>
              <label className="block">
                <span className="flex items-center justify-between text-xs font-bold text-ink-muted">
                  Gap between cells <span className="tabular-nums text-primary-soft">{innerMm} mm</span>
                </span>
                <input type="range" min={0} max={15} step={1} value={innerMm} onChange={(e) => setInnerMm(Number(e.target.value))}
                  aria-label="Gap between cells in millimetres"
                  className="mt-2 w-full cursor-pointer appearance-none rounded-full bg-elevated py-1.5 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-primary-strong [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-primary-strong" />
              </label>
            </div>

            <div className={`mt-3 flex flex-wrap items-center gap-3 border-t border-surface-2 pt-3 transition-opacity ${sameAsOriginal ? 'pointer-events-none opacity-40 select-none' : ''}`} aria-disabled={sameAsOriginal}>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
                <input type="checkbox" checked={borders} onChange={(e) => setBorders(e.target.checked)} className="h-4 w-4 rounded border-elevated accent-[var(--color-primary)]" /> Cell borders
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
                <input type="checkbox" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} className="h-4 w-4 rounded border-elevated accent-[var(--color-primary)]" /> Page numbers
              </label>
              <span className="ml-auto text-[11px] tabular-nums text-ink-faint">{pwMM}×{phMM} mm · vector · pdf-lib</span>
            </div>

            {error && <p role="alert" className="mt-3 rounded-xl border border-danger/30 bg-danger-faint/50 px-3 py-2 text-xs font-semibold text-danger">{error}</p>}

            <div className="mt-4 flex gap-2">
              <button type="button" onClick={() => setStep('upload')} className="h-11 rounded-full border border-elevated bg-surface px-5 text-sm font-bold text-ink hover:bg-surface-2">
                ← Files
              </button>
              <button type="button" onClick={generate} disabled={busy || totalPages === 0}
                className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-primary-strong px-5 text-sm font-bold text-white shadow-md shadow-primary/20 hover:bg-primary-deep active:scale-[0.98] disabled:opacity-40">
                {busy ? (<><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{progress ?? 'Building…'}</>) : sameAsOriginal ? (<><Download className="h-4 w-4" aria-hidden="true" />Download original PDF</>) : (`Generate ${perSheet}-up PDF`)}
              </button>
            </div>
          </section>

          {/* Live real-page preview — instant, auto-composed from cache */}
          <section aria-label="Live sheet preview" className="flex flex-col gap-3 rounded-2xl border border-surface-2 bg-surface/90 p-3.5 shadow-lg lg:sticky lg:top-[76px] sm:p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-ink">Live preview</span>
              <span className="rounded-full border border-elevated bg-surface-2/60 px-2 py-0.5 text-[11px] font-bold tabular-nums text-ink-muted">
                {sameAsOriginal ? 'original · your pages' : `${orientation === 'LANDSCAPE' ? 'landscape' : 'portrait'} · your pages`}
              </span>
            </div>

            <NupLivePreview mergedBytes={mergedBytes} opts={previewOpts} totalPages={totalPages} />

            <ul className="flex flex-col gap-1 border-t border-surface-2 pt-2 text-[11px] leading-relaxed text-ink-muted">
              {sameAsOriginal ? (
                <>
                  <li className="flex justify-between"><span>Format</span><span className="font-bold text-ink">Original 1:1 · no layout</span></li>
                  <li className="flex justify-between"><span>Total</span><span className="font-bold tabular-nums text-ink">{totalPages} page{totalPages === 1 ? '' : 's'} unchanged</span></li>
                </>
              ) : (
                <>
                  <li className="flex justify-between"><span>Format</span><span className="font-bold text-ink">{perSheet} per sheet · {grid.cols}×{grid.rows}</span></li>
                  <li className="flex justify-between"><span>Cell size</span><span className="font-bold tabular-nums text-ink">{Math.round(planSheet(opts).cellW / 2.8346)}×{Math.round(planSheet(opts).cellH / 2.8346)} mm</span></li>
                  <li className="flex justify-between"><span>Margins</span><span className="font-bold tabular-nums text-ink">{outerMm} mm outer · {innerMm} mm gap</span></li>
                  <li className="flex justify-between"><span>Total</span><span className="font-bold tabular-nums text-ink">{totalPages} {totalPages === 1 ? 'page' : 'pages'} → {totalSheets} {totalSheets === 1 ? 'sheet' : 'sheets'}</span></li>
                </>
              )}
            </ul>
          </section>
        </div>
      )}

      {/* ---------------- DONE — premium with illustration ---------------- */}
      {step === 'done' && result && (
        <section aria-label="N-up result" className="rounded-2xl border border-success/30 bg-success/5 p-4 shadow-lg">
          <div className="flex flex-col items-center gap-3 pb-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/illustrations/order-delivered.svg" alt="" aria-hidden="true" className="h-36 sm:h-44 w-auto max-w-[280px] object-contain" loading="lazy" />
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-success/15 text-success">
              <Check className="h-5 w-5" aria-hidden="true" />
            </div>
          </div>
          <div className="text-center">
            <p className="text-sm font-bold text-ink">{result.sheets} {sameAsOriginal ? `original page${result.sheets === 1 ? '' : 's'} ready · no layout` : `sheet${result.sheets === 1 ? '' : 's'} ready · ${perSheet}-up · ${paper} ${orientation.toLowerCase()}`}</p>
            <p className="text-xs tabular-nums text-ink-muted">{totalPages} {totalPages === 1 ? 'page' : 'pages'} → {result.sheets} {result.sheets === 1 ? 'sheet' : 'sheets'} · {fmtBytes(result.blob.size)} · built in {(result.ms / 1000).toFixed(1)}s</p>
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={download}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-primary-strong px-5 text-sm font-bold text-white shadow-md shadow-primary/20 hover:bg-primary-deep active:scale-[0.98]">
              <Download className="h-4 w-4" aria-hidden="true" /> Download PDF
            </button>
            <button type="button" onClick={reset}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-elevated bg-surface px-5 text-sm font-bold text-ink hover:bg-surface-2">
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Again
            </button>
          </div>
          <div className="mt-3 flex justify-center">
            <DuplexPrintHelper
              pdf={result.blob}
              baseName={sameAsOriginal ? 'original-pages' : `n-up-${format}-${paper.toLowerCase()}-${orientation.toLowerCase()}`}
              sheets={result.sheets}
            />
          </div>
          <p className="mt-2 text-center text-[11px] text-ink-faint">{sameAsOriginal ? 'Untouched pages — exactly as uploaded, just merged.' : 'Vector output — text stays razor-sharp at any print size.'}</p>
        </section>
      )}
    </div>
  );
};
