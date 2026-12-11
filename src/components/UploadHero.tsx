import React, { useState } from 'react';
import { Film, Upload, Wand2 } from 'lucide-react';
import type { LimitsInfo } from '../types/studio';

interface UploadHeroProps {
  onFileSelected: (file: File) => void;
  onPickVideo: () => void;
  onLoadSample: (variant: 'street' | 'portrait') => void;
  isUploading: boolean;
  uploadProgress: number;
  uploadStage: string;
  sampleLoading: 'street' | 'portrait' | null;
  limits: LimitsInfo | null;
}

export const UploadHero: React.FC<UploadHeroProps> = ({
  onFileSelected,
  onPickVideo,
  onLoadSample,
  isUploading,
  uploadProgress,
  uploadStage,
  sampleLoading,
  limits,
}) => {
  const [isDragging, setIsDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  return (
    <section id="studio" className="mx-auto max-w-[1440px] px-4 pt-8 pb-10 sm:px-6 lg:pt-12">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-stretch">
        {/* Left: Focal Upload Dropzone & CTA */}
        <div className="lg:col-span-7 flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <p className="text-sm font-medium text-sky-400">
              KAPTAAN AI VIDEO ENHANCER
            </p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-5xl [text-wrap:balance]">
              One Click. Crystal Clear. Ultra HD 4K.
            </h1>
            <p className="max-w-2xl text-base leading-relaxed text-slate-300">
              Turn blurry 144p–1080p footage into crisp 4K Ultra HD video with Ultra Fast ~10s
              short-clip AI restoration, noise removal, face detail recovery, stabilization, and
              full timeline editing—free with zero watermarks.
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-7 text-center transition-colors sm:p-10 ${
              isDragging
                ? 'border-sky-400 bg-blue-950/25'
                : 'border-white/15 bg-[#10141F] hover:border-violet-500/60'
            }`}
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-violet-600/20 text-violet-300">
              <Upload className="h-7 w-7" aria-hidden="true" />
            </div>

            <h2 className="font-display text-lg font-semibold text-white">
              Drag and drop your video here
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              MP4, MOV, 3GP, WebM, MKV or AVI · Up to {limits?.maxFileSizeMb ?? 250} MB ·{' '}
              {limits?.maxDurationSec ?? 180}s max
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={isUploading || sampleLoading !== null}
                onClick={onPickVideo}
                className="inline-flex min-h-[48px] items-center justify-center gap-2.5 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-7 py-3 text-base font-semibold text-white shadow-lg shadow-violet-950/40 hover:from-violet-500 hover:to-blue-500 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 transition-all cursor-pointer whitespace-nowrap"
              >
                <Upload className="h-5 w-5" aria-hidden="true" />
                <span>
                  {isUploading ? `Uploading ${uploadProgress}%` : 'Upload Video'}
                </span>
              </button>
            </div>

            {isUploading && (
              <div className="mt-5 w-full max-w-sm space-y-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full bg-gradient-to-r from-violet-500 to-sky-400 transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
                {uploadStage && (
                  <p className="text-xs font-medium text-sky-300">{uploadStage}</p>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
            <span>Free access</span>
            <span aria-hidden="true">·</span>
            <span>No watermark</span>
            <span aria-hidden="true">·</span>
            <span>Mobile optimized</span>
            <span aria-hidden="true">·</span>
            <span>
              Temp files auto-delete in {limits?.tempRetentionMinutes ?? 25} min
            </span>
          </div>
        </div>

        {/* Right: Real Test Sample Clips */}
        <div className="lg:col-span-5 flex flex-col justify-between rounded-xl border border-white/10 bg-[#10141F] p-5 sm:p-6">
          <div>
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-semibold text-white">
                Instant 360p Test Clips
              </h2>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                6s · MP4
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-400">
              No video handy? Load a real compressed 360p sample clip and test One-Click 4K AI
              restoration immediately.
            </p>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1">
            {/* Sample 1: Rainy Street */}
            <button
              type="button"
              disabled={isUploading || sampleLoading !== null}
              onClick={() => onLoadSample('street')}
              className="group relative flex items-center gap-4 overflow-hidden rounded-lg border border-white/10 bg-[#151A28] p-3 text-left hover:border-sky-400/50 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <div className="relative h-20 w-32 shrink-0 overflow-hidden rounded-md bg-gradient-to-br from-slate-800 to-slate-900">
                <img
                  src="/src/assets/images/sample_cinema_street_1796899589240.jpg"
                  alt="Rainy evening city street sample"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                <Film
                  className="absolute bottom-1.5 left-1.5 h-3.5 w-3.5 text-slate-200"
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-display text-sm font-semibold text-white">
                  Rainy City Street
                </div>
                <div className="mt-0.5 text-xs text-slate-400">
                  Low-light grain · Handheld jitter · 360p
                </div>
                <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-sky-400">
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {sampleLoading === 'street' ? 'Generating clip...' : 'Load Sample'}
                  </span>
                </div>
              </div>
            </button>

            {/* Sample 2: Studio Portrait */}
            <button
              type="button"
              disabled={isUploading || sampleLoading !== null}
              onClick={() => onLoadSample('portrait')}
              className="group relative flex items-center gap-4 overflow-hidden rounded-lg border border-white/10 bg-[#151A28] p-3 text-left hover:border-violet-400/50 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <div className="relative h-20 w-32 shrink-0 overflow-hidden rounded-md bg-gradient-to-br from-slate-800 to-slate-900">
                <img
                  src="/src/assets/images/sample_portrait_studio_1796899591161.jpg"
                  alt="Studio filmmaker portrait sample"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                <Film
                  className="absolute bottom-1.5 left-1.5 h-3.5 w-3.5 text-slate-200"
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-display text-sm font-semibold text-white">
                  Studio Portrait
                </div>
                <div className="mt-0.5 text-xs text-slate-400">
                  Face detail · Compression blur · 360p
                </div>
                <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-violet-300">
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {sampleLoading === 'portrait' ? 'Generating clip...' : 'Load Sample'}
                  </span>
                </div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
