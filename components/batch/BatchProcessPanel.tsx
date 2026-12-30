'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, XCircle, MinusCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ExportService } from '@/lib/services/ExportService';
import { buildZip } from '@/lib/toimages/zipWriter';
import { runBatch, type BatchItem } from '@/lib/batch/batchRunner';
import type { UploadedPdfItem } from '@/lib/workflow/types';
import type { LayoutConfig, ProcessingParameters } from '@/lib/optimizer/types';

interface BatchProcessPanelProps {
  items: UploadedPdfItem[];
  /** Effective processing parameters (preset + toggles already merged). */
  params: ProcessingParameters;
  layout: LayoutConfig;
  /** True while the normal single-document workflow is busy. */
  disabled: boolean;
  /** Lets the parent block the normal workflow while a batch is running (one engine, one job at a time). */
  onRunningChange: (running: boolean) => void;
  /** Injectable for tests. */
  runBatchImpl?: typeof runBatch;
}

const ZIP_NAME = 'Batch-PrintReady.zip';

function StatusIcon({ status }: { status: BatchItem['status'] }) {
  switch (status) {
    case 'done':
      return <CheckCircle2 className="h-4 w-4 shrink-0 text-success-soft" aria-label="Done" />;
    case 'failed':
      return <XCircle className="h-4 w-4 shrink-0 text-danger-soft" aria-label="Failed" />;
    case 'cancelled':
      return <MinusCircle className="h-4 w-4 shrink-0 text-ink-muted" aria-label="Cancelled" />;
    case 'processing':
      return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary-soft" aria-label="Processing" />;
    default:
      return <span className="h-4 w-4 shrink-0 rounded-full border border-elevated" aria-label="Waiting" />;
  }
}

/**
 * Dark Print batch mode: instead of merging the uploaded PDFs into one document, process each on its own
 * with the current settings and get one print-ready PDF per file (plus a ZIP). Collapsed by default.
 */
export function BatchProcessPanel({ items, params, layout, disabled, onRunningChange, runBatchImpl = runBatch }: BatchProcessPanelProps) {
  const [results, setResults] = useState<BatchItem[] | null>(null);
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const onRunningChangeRef = useRef(onRunningChange);
  onRunningChangeRef.current = onRunningChange;

  // Leaving the screen stops the run and unblocks the rest of the workflow.
  useEffect(
    () => () => {
      abortRef.current?.abort();
      onRunningChangeRef.current(false);
    },
    [],
  );

  const start = useCallback(async () => {
    if (running) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setResults(null);
    onRunningChangeRef.current(true);
    try {
      const final = await runBatchImpl({
        inputs: items.map((item) => ({ id: item.id, name: item.name, buffer: item.arrayBuffer })),
        params,
        layout,
        signal: controller.signal,
        onUpdate: setResults,
      });
      setResults(final);
    } finally {
      abortRef.current = null;
      setRunning(false);
      onRunningChangeRef.current(false);
    }
  }, [running, runBatchImpl, items, params, layout]);

  const cancel = useCallback(() => abortRef.current?.abort(), []);

  if (items.length < 2) return null;

  const done = results?.filter((r) => r.status === 'done') ?? [];
  const failed = results?.filter((r) => r.status === 'failed').length ?? 0;
  const finished = results !== null && !running;

  const downloadOne = (item: BatchItem) => {
    if (item.blob) ExportService.downloadBlob(item.blob, item.outputName);
  };

  const downloadZip = async () => {
    const entries = await Promise.all(done.map(async (r) => ({ name: r.outputName, data: new Uint8Array(await r.blob!.arrayBuffer()) })));
    const zip = buildZip(entries);
    ExportService.downloadBlob(new Blob([zip as unknown as BlobPart], { type: 'application/zip' }), ZIP_NAME);
  };

  return (
    <details className="rounded-2xl border border-surface-2 bg-surface/90 px-4 py-3 shadow-lg">
      <summary className="cursor-pointer text-sm font-bold text-ink">Process each file separately (one PDF per file + ZIP)</summary>
      <div className="mt-3 flex flex-col gap-3 text-xs leading-relaxed text-ink-muted">
        <p>
          Instead of merging, every file is whitened and arranged on its own with your current settings and layout. There is no
          page-by-page review in this mode, so excluded pages, manual white-box fixes and keep-original pins are not applied.
          Files are processed one after another on your device; nothing is uploaded.
        </p>

        {!running && (
          <div>
            <Button variant="secondary" size="md" onClick={() => void start()} disabled={disabled}>
              {finished ? 'Process again' : `Process ${items.length} files separately`}
            </Button>
          </div>
        )}
        {running && (
          <div>
            <Button variant="danger" size="md" onClick={cancel}>
              Cancel
            </Button>
          </div>
        )}

        {results && (
          <>
            <ul className="flex flex-col gap-1.5" aria-label="Batch progress">
              {results.map((r) => (
                <li key={r.id} className="flex items-center gap-2 rounded-lg bg-surface-2/50 px-3 py-2">
                  <StatusIcon status={r.status} />
                  <span className="min-w-0 flex-1 truncate font-semibold text-ink" title={r.name}>
                    {r.name}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {r.status === 'processing' && `${r.percent}%`}
                    {r.status === 'done' && (r.inkSavedPct != null ? `~${r.inkSavedPct}% less ink` : `${r.pages} pages`)}
                    {r.status === 'waiting' && 'Waiting'}
                    {r.status === 'cancelled' && 'Cancelled'}
                  </span>
                  {r.status === 'done' && (
                    <button
                      type="button"
                      onClick={() => downloadOne(r)}
                      className="shrink-0 rounded-md p-2 hover:text-ink"
                      aria-label={`Download ${r.outputName}`}
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  {r.status === 'failed' && (
                    <span role="alert" className="max-w-[45%] shrink-0 text-right font-semibold text-danger-soft">
                      {r.error}
                    </span>
                  )}
                </li>
              ))}
            </ul>

            <div aria-live="polite" className="font-semibold text-ink">
              {running
                ? `Processing… ${done.length} of ${results.length} done`
                : `${done.length} of ${results.length} done${failed ? `, ${failed} failed` : ''}`}
            </div>

            {finished && done.length > 0 && (
              <div>
                <Button variant="primary" size="md" onClick={() => void downloadZip()}>
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {done.length === 1 ? 'Download PDF' : `Download all (${done.length} PDFs, ZIP)`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </details>
  );
}
