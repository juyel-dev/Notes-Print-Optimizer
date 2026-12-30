'use client';

import React, { useState, useRef, useEffect } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Droplet, CheckCircle2, ChevronLeft, ChevronRight, ArrowRight } from 'lucide-react';
import { ProcessedPage } from '@/lib/optimizer/types';
import { memoryManager } from '@/lib/optimizer/memoryManager';
import { INK_SAVED_TOOLTIP, inkReductionPct } from '@/lib/optimizer/inkMath';

interface BeforeAfterSliderProps {
  page: ProcessedPage;
  /** Merged source PDF bytes - used to lazily re-render the original page. */
  mergedPdfBytes?: Uint8Array | null;
  onClose?: () => void;
}

export const BeforeAfterSlider: React.FC<BeforeAfterSliderProps> = ({ page, mergedPdfBytes }) => {
  const [sliderPos, setSliderPos] = useState(50); // 0% to 100%
  const [isDragging, setIsDragging] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [origUrl, setOrigUrl] = useState<string>('');
  const [optUrl, setOptUrl] = useState<string>('');
  const containerRef = useRef<HTMLDivElement>(null);
  const createdUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    let isCancelled = false;

    const loadImages = async () => {
      let origCanvas: HTMLCanvasElement | null = null;
      let optCanvas: HTMLCanvasElement | null = null;
      try {
        const { PdfExporter } = await import('@/lib/optimizer/pdfExporter');
        const optimizedImageData = await PdfExporter.loadOptimizedImageData(page);
        // Render original at SAME width as optimized → same scale, pixel-perfect
        // alignment for the slider. Then crop to match optimized's banner crop
        // so dark headers don't cause vertical drift.
        let originalImageData = await PdfExporter.loadOriginalImageData(page, mergedPdfBytes ?? null, optimizedImageData.width);

        // If the kernel banner-cropped, crop the original the same way for visual alignment
        const cTop = Math.floor(originalImageData.height * ((page.parameters.bannerCropTopPct ?? 0) / 100));
        const cBot = Math.floor(originalImageData.height * ((page.parameters.bannerCropBottomPct ?? 0) / 100));
        const croppedH = originalImageData.height - cTop - cBot;
        if ((cTop > 0 || cBot > 0) && croppedH > 0 && Math.abs(croppedH - optimizedImageData.height) <= 2) {
          const cropped = new Uint8ClampedArray(optimizedImageData.width * optimizedImageData.height * 4);
          const copyH = Math.min(croppedH, optimizedImageData.height);
          const W = originalImageData.width;
          for (let y = 0; y < copyH; y++) {
            const srcRow = y + cTop;
            const srcStart = srcRow * W * 4;
            const dstStart = y * W * 4;
            cropped.set(originalImageData.data.subarray(srcStart, srcStart + W * 4), dstStart);
          }
          originalImageData = new ImageData(cropped, optimizedImageData.width, optimizedImageData.height);
        } else if (Math.abs(originalImageData.width - optimizedImageData.width) > 2 || Math.abs(originalImageData.height - optimizedImageData.height) > 2) {
          // Scale mismatch (should not happen with targetWidth) — fall back to thumbnail to avoid mis-aligned slider
          console.warn(`[slider] dimension mismatch page ${page.pageIndex + 1}: orig ${originalImageData.width}x${originalImageData.height} vs opt ${optimizedImageData.width}x${optimizedImageData.height}`);
        }

        origCanvas = document.createElement('canvas');
        origCanvas.width = originalImageData.width;
        origCanvas.height = originalImageData.height;
        const origCtx = origCanvas.getContext('2d');
        if (!origCtx) throw new Error('Could not initialize the original comparison canvas.');
        origCtx.putImageData(originalImageData, 0, 0);

        optCanvas = document.createElement('canvas');
        optCanvas.width = optimizedImageData.width;
        optCanvas.height = optimizedImageData.height;
        const optCtx = optCanvas.getContext('2d');
        if (!optCtx) throw new Error('Could not initialize the optimized comparison canvas.');
        optCtx.putImageData(optimizedImageData, 0, 0);

        if (!isCancelled) {
          const [origBlob, optBlob] = await Promise.all([
            new Promise<Blob>((resolve, reject) => {
              origCanvas!.toBlob((blob) => {
                if (blob && blob.size > 0) resolve(blob);
                else reject(new Error('Could not encode the original comparison image.'));
              }, 'image/jpeg', 0.6);
            }),
            new Promise<Blob>((resolve, reject) => {
              optCanvas!.toBlob((blob) => {
                if (blob && blob.size > 0) resolve(blob);
                else reject(new Error('Could not encode the optimized comparison image.'));
              }, 'image/jpeg', 0.6);
            }),
          ]);
          if (isCancelled) return;

          // Commit the new URLs first, then revoke the previous page's URLs -
          // revoking before state commits would blank the still-displayed image.
          const nextUrls = [URL.createObjectURL(origBlob), URL.createObjectURL(optBlob)];
          setOrigUrl(nextUrls[0]);
          setOptUrl(nextUrls[1]);
          createdUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
          createdUrlsRef.current = nextUrls;
        }
      } catch (err) {
        console.error('Failed to load page inspection images:', err);
        if (!isCancelled) {
          setOrigUrl(page.thumbnailDataUrl);
          setOptUrl(page.thumbnailDataUrl);
        }
      } finally {
        if (origCanvas) memoryManager.disposeCanvas(origCanvas);
        if (optCanvas) memoryManager.disposeCanvas(optCanvas);
      }
    };

    loadImages();

    return () => {
      isCancelled = true;
      createdUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      createdUrlsRef.current = [];
    };
  }, [page, mergedPdfBytes]);

  const handleMove = (clientX: number) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const pct = Math.max(0, Math.min(100, (x / rect.width) * 100));
    setSliderPos(pct);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSliderPos((p) => Math.max(0, p - 5));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSliderPos((p) => Math.min(100, p + 5));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setSliderPos(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setSliderPos(100);
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    handleMove(e.clientX);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    setIsDragging(true);
    if (e.touches.length > 0) handleMove(e.touches[0].clientX);
  };

  const handleMouseUp = () => setIsDragging(false);

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging) handleMove(e.clientX);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length > 0) handleMove(e.touches[0].clientX);
  };

  const inkSaved = inkReductionPct(page.inkCoverageBeforePct, page.inkCoverageAfterPct);

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-surface-2 bg-surface p-4 shadow-xl">
      {/* Top Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-2 pb-3">
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-primary/20 px-2.5 py-1 text-xs font-bold text-primary-soft border border-primary/30">
            Page {page.pageIndex + 1}
          </span>
          <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-semibold text-ink-muted">
            {page.profile.classification.replace('_', ' ')}
          </span>
        </div>

        {/* Estimated ink reduction metric */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="flex items-center gap-1 font-medium text-ink-muted">
            <Droplet className="h-3.5 w-3.5 text-ink-muted" />
            <span>Before: <strong className="text-ink">{page.inkCoverageBeforePct}% Ink</strong></span>
          </div>
          <ArrowRight className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
          <div className="flex items-center gap-1.5 font-semibold text-success">
            <CheckCircle2 className="h-3.5 w-3.5 text-success" />
            <span>Optimized: <strong>{page.inkCoverageAfterPct}% Ink</strong></span>
            {inkSaved !== null && (
              <span
                title={INK_SAVED_TOOLTIP}
                className="rounded-full bg-success-faint px-2 py-0.5 text-[11px] font-bold text-success-soft border border-success-strong/30"
              >
                ~{inkSaved}% less ink
              </span>
            )}
          </div>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))}
            aria-label="Zoom in"
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-surface-2 text-ink-muted hover:bg-elevated hover:text-ink"
            title="Zoom In"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.75, z - 0.25))}
            aria-label="Zoom out"
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-surface-2 text-ink-muted hover:bg-elevated hover:text-ink"
            title="Zoom Out"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => { setZoom(1); setSliderPos(50); }}
            aria-label="Reset zoom"
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-surface-2 text-ink-muted hover:bg-elevated hover:text-ink"
            title="Reset Zoom"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Interactive Split View Container — hardened for touch drag + no callout */}
      <div
        ref={containerRef}
        role="slider"
        tabIndex={0}
        aria-label="Before after comparison slider"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(sliderPos)}
        aria-valuetext={`${Math.round(sliderPos)} percent optimized visible`}
        className="relative h-[360px] sm:h-[480px] w-full cursor-col-resize select-none-touch overflow-hidden rounded-xl border border-surface-2 bg-bg flex items-center justify-center p-3 shadow-inner [touch-action:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-soft"
        style={{ WebkitTouchCallout: 'none' } as React.CSSProperties}
        onContextMenu={(e) => e.preventDefault()}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onMouseMove={handleMouseMove}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleMouseUp}
        onTouchCancel={handleMouseUp}
        onTouchMove={handleTouchMove}
        onKeyDown={handleKeyDown}
      >
        {/* Optimized Image (Base Layer - Right Side) */}
        {optUrl && (
          <div className="absolute inset-0 flex items-center justify-center p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={optUrl}
              alt="Optimized page preview"
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              style={{ transform: `scale(${zoom})`, WebkitTouchCallout: 'none' } as React.CSSProperties}
              className="pointer-events-none max-h-full max-w-full select-none object-contain transition-transform duration-100 shadow-xl"
            />
          </div>
        )}

        {/* Original Image (Clipped Layer - Left Side via clipPath) */}
        {origUrl && (
          <div
            className="absolute inset-0 flex items-center justify-center p-3"
            style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={origUrl}
              alt="Original page preview"
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              style={{ transform: `scale(${zoom})`, WebkitTouchCallout: 'none' } as React.CSSProperties}
              className="pointer-events-none max-h-full max-w-full select-none object-contain transition-transform duration-100 shadow-xl"
            />
          </div>
        )}

        {/* Vertical Divider Handle Line */}
        <div
          className="absolute bottom-0 top-0 z-10 w-0.5 bg-primary shadow-md shadow-primary/50"
          style={{ left: `${sliderPos}%` }}
        >
          <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary-strong p-2 text-white shadow-lg ring-2 ring-white/80 active:scale-110 transition-transform">
            <div className="flex items-center gap-0.5 text-2xs font-bold">
              <ChevronLeft className="h-3 w-3" aria-hidden="true" />
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            </div>
          </div>
        </div>

        {/* Side Labels */}
        <div className="pointer-events-none absolute left-3 top-3 rounded-md bg-surface/90 px-2.5 py-1 text-xs font-semibold text-ink-muted border border-surface-2 backdrop-blur-xs">
          Original Raw
        </div>
        <div className="pointer-events-none absolute right-3 top-3 rounded-md bg-success-faint/90 px-2.5 py-1 text-xs font-semibold text-success-soft border border-success-deep/80 backdrop-blur-xs">
          Optimized Print
        </div>
      </div>

      <p className="text-center text-xs text-ink-muted">
        Swipe or drag the slider left & right to compare raw dark slide vs whitening print output.
      </p>
    </div>
  );
};