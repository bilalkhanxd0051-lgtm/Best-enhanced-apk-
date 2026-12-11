import React from 'react';
import { Download, Eye, Loader2, Sparkles, X, Zap } from 'lucide-react';
import type { EnhancementOptions, ProcessingJob, ProcessingMode } from '../types/studio';

interface ProcessingBarProps {
  options: EnhancementOptions;
  job: ProcessingJob | null;
  isBusy: boolean;
  onSelectMode: (mode: ProcessingMode) => void;
  onRunEnhance: (previewOnly: boolean, modeOverride?: ProcessingMode) => void;
  onCancelJob: () => void;
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export const ProcessingBar: React.FC<ProcessingBarProps> = ({
  options,
  job,
  isBusy,
  onSelectMode,
  onRunEnhance,
  onCancelJob,
}) => {
  const resBadge =
    options.targetResolution === '4k'
      ? '4K Ultra HD'
      : options.targetResolution === '2k'
      ? '2K QHD'
      : options.targetResolution === 'original'
      ? 'Original Res'
      : options.targetResolution.toUpperCase();

  const isPreviewMode = options.processingMode === 'fast_preview';
  const isHighQuality = options.processingMode === 'high_quality_4k';

  const primaryCtaLabel = isPreviewMode
    ? 'Render 4s Fast Preview'
    : isHighQuality
    ? `Enhance to ${resBadge} (HQ)`
    : `Ultra Fast Enhance (${resBadge})`;

  return (
    <div className="rounded-xl border border-white/10 bg-[#10141F] p-4 sm:p-5 space-y-4">
      {/* Mode Selector Strip */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {(
          [
            {
              id: 'ultra_fast' as ProcessingMode,
              title: 'Ultra Fast Enhance',
              sub: '~10s for short clips · TikTok / Reels',
              icon: Zap,
            },
            {
              id: 'fast_preview' as ProcessingMode,
              title: '4s Fast Preview',
              sub: '~5s instant comparison sample',
              icon: Eye,
            },
            {
              id: 'high_quality_4k' as ProcessingMode,
              title: 'High Quality 4K',
              sub: 'Max detail · Lanczos & 2-pass stab',
              icon: Sparkles,
            },
          ] as const
        ).map((m) => {
          const Icon = m.icon;
          const active = options.processingMode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              disabled={isBusy}
              onClick={() => onSelectMode(m.id)}
              className={`flex min-h-[48px] items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                active
                  ? 'border-sky-400 bg-sky-500/15 text-white'
                  : 'border-white/10 bg-[#0B0E17] text-slate-300 hover:border-white/25'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  active ? 'text-sky-400' : 'text-slate-400'
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{m.title}</div>
                <div className="text-[11px] text-slate-400 truncate">{m.sub}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Action Bar */}
      <div className="flex flex-col gap-4 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="font-display text-base font-semibold text-white">
            One-Click AI Enhancement &amp; Export
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
            <span>Target: {resBadge}</span>
            <span aria-hidden="true">·</span>
            <span>Format: MP4</span>
            <span aria-hidden="true">·</span>
            <span>Aspect: {options.aspectRatio}</span>
            <span aria-hidden="true">·</span>
            <span>Zero watermark</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {!isBusy && (
            <>
              {!isPreviewMode && (
                <button
                  type="button"
                  onClick={() => onRunEnhance(true, 'fast_preview')}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-white/15 bg-[#161B29] px-4 py-2.5 text-sm font-medium text-slate-200 hover:border-sky-400/50 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Eye className="h-4 w-4 text-sky-400" aria-hidden="true" />
                  <span>4s Fast Preview</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onRunEnhance(isPreviewMode, options.processingMode)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-violet-950/40 hover:from-violet-500 hover:to-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                {options.processingMode === 'ultra_fast' ? (
                  <Zap className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{primaryCtaLabel}</span>
              </button>
            </>
          )}

          {isBusy && (
            <button
              type="button"
              onClick={onCancelJob}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-sm font-medium text-rose-200 hover:bg-rose-950/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>Cancel Processing</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Processing Progress & ETA */}
      {job && (isBusy || job.status === 'completed' || job.status === 'failed') && (
        <div className="border-t border-white/10 pt-4">
          {isBusy && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="flex items-center gap-2 font-medium text-slate-200">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" aria-hidden="true" />
                  <span>{job.stageLabel}</span>
                </span>
                <span className="font-mono tabular-nums text-sky-300">
                  {job.progress}%
                  {job.etaSeconds !== null ? ` · ~${job.etaSeconds}s left` : ''}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-gradient-to-r from-violet-500 to-sky-400 transition-all duration-200"
                  style={{ width: `${Math.max(3, job.progress)}%` }}
                />
              </div>
            </div>
          )}

          {job.status === 'completed' && job.downloadUrl && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-emerald-400">
                  {job.previewOnly
                    ? '4-Second Comparison Preview Ready'
                    : 'Enhanced Video Ready for Download'}
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 text-xs font-mono tabular-nums text-slate-300">
                  <span>
                    {job.outputWidth}×{job.outputHeight}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(job.outputSizeBytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span>MP4 H.264</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {job.previewOnly && (
                  <button
                    type="button"
                    onClick={() => onRunEnhance(false, 'ultra_fast')}
                    className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-5 py-2 text-sm font-semibold text-white hover:from-violet-500 hover:to-blue-500 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Zap className="h-4 w-4" aria-hidden="true" />
                    <span>Render Full Video</span>
                  </button>
                )}

                <a
                  href={job.downloadUrl}
                  download
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {job.previewOnly ? 'Download Preview MP4' : 'Download Enhanced MP4'}
                  </span>
                </a>
              </div>
            </div>
          )}

          {job.status === 'failed' && job.error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-200">
              {job.error}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
