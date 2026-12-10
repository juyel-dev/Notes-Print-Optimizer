'use client';

import React, { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { ExportService } from '@/lib/services/ExportService';
import { buildDuplexPart, canDuplex, duplexFileName, type DuplexPart } from '@/lib/print/duplexSplit';

interface DuplexPrintHelperProps {
  /** The final print PDF (sheet 1 = page 1). */
  pdf: Blob;
  /** File name without extension, used to name the parts. */
  baseName: string;
  /** Number of sheets in `pdf`. */
  sheets: number;
}

const BUTTON =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-elevated bg-surface px-4 py-2 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-60';

const PARTS: Array<{ part: DuplexPart; step: string; label: string; hint: string }> = [
  { part: 'front', step: '1', label: 'Front sides', hint: 'Print this first.' },
  { part: 'back-reversed', step: '2', label: 'Back sides', hint: 'Then this, after reloading the paper. Works for most printers.' },
];

/**
 * "My printer has no double-sided printing": splits the print PDF into a front-sides file and a back-sides
 * file. Collapsed by default so it never gets in the way of the normal download.
 */
export function DuplexPrintHelper({ pdf, baseName, sheets }: DuplexPrintHelperProps) {
  const [busy, setBusy] = useState<DuplexPart | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!canDuplex(sheets)) return null;

  const download = async (part: DuplexPart) => {
    setBusy(part);
    setError(null);
    try {
      const bytes = new Uint8Array(await pdf.arrayBuffer());
      const out = await buildDuplexPart(bytes, part);
      ExportService.downloadBlob(new Blob([out as unknown as BlobPart], { type: 'application/pdf' }), duplexFileName(baseName, part));
    } catch {
      setError('Could not prepare that file. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const oddNote = sheets % 2 === 1 ? ' One blank page is added to the back-sides file so both passes stay in step.' : '';

  return (
    <details className="group w-full max-w-md rounded-xl border border-surface-2 bg-surface-2/40 px-4 py-3 text-left">
      <summary className="cursor-pointer text-sm font-bold text-ink">Printer without double-sided printing?</summary>
      <div className="mt-3 space-y-3 text-xs leading-relaxed text-ink-muted">
        <p>
          Print the front sides, put the paper back in the tray so the blank side is printed next, then print the back
          sides. Try 2 sheets first to learn how your printer wants the paper reloaded.{oddNote}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          {PARTS.map(({ part, step, label, hint }) => (
            <button key={part} type="button" className={BUTTON} disabled={busy !== null} onClick={() => void download(part)} title={hint}>
              {busy === part ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
              {step}. {label}
            </button>
          ))}
        </div>
        <p>
          If the back sides come out in the wrong order (some printers stack pages face-up), use{' '}
          <button type="button" className="font-semibold underline underline-offset-2 hover:text-ink disabled:opacity-60" disabled={busy !== null} onClick={() => void download('back')}>
            back sides in normal order
          </button>
          .
        </p>
        {error && (
          <p role="alert" className="font-semibold text-danger-soft">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}
