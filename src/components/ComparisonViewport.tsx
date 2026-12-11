import React, { useEffect, useRef, useState } from 'react';
import {
  Columns2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AspectRatioOption, ProcessingJob, VideoMetadata } from '../types/studio';

interface ComparisonViewportProps {
  video: VideoMetadata;
  job: ProcessingJob | null;
  trimStart: number;
  trimEnd: number;
  speed: number;
  aspectRatio: AspectRatioOption;
  overlayText: string;
  textPosition: 'top' | 'center' | 'bottom';
}

type ViewMode = 'split' | 'after' | 'before';

function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export const ComparisonViewport: React.FC<ComparisonViewportProps> = ({
  video,
  job,
  trimStart,
  trimEnd,
  speed,
  aspectRatio,
  overlayText,
  textPosition,
}) => {
  const beforeRef = useRef<HTMLVideoElement | null>(null);
  const afterRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(video.durationSec);
  const [splitPercent, setSplitPercent] = useState(50);
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [isDraggingSlider, setIsDraggingSlider] = useState(false);
  const [previewError, setPreviewError] = useState(false);

  const hasEnhancedOutput = job?.status === 'completed' && Boolean(job.outputUrl);
  const safeSpeed = Math.max(0.5, speed || 1);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(video.durationSec);
    setPreviewError(false);
    if (hasEnhancedOutput) {
      setViewMode('split');
    }
  }, [video.id, hasEnhancedOutput, job?.jobId]);

  const mapAfterToBeforeTime = (afterTime: number): number => {
    const mapped = trimStart + afterTime * safeSpeed;
    return Math.min(Math.max(0, video.durationSec - 0.05), Math.max(0, mapped));
  };

  const syncPlayState = async () => {
    const before = beforeRef.current;
    const after = afterRef.current;
    if (!before) return;

    if (isPlaying) {
      before.pause();
      after?.pause();
      setIsPlaying(false);
    } else {
      if (hasEnhancedOutput && after) {
        const expectedBefore = mapAfterToBeforeTime(after.currentTime);
        if (Math.abs(before.currentTime - expectedBefore) > 0.12) {
          before.currentTime = expectedBefore;
        }
        before.playbackRate = safeSpeed;
        await Promise.allSettled([after.play(), before.play()]);
      } else {
        before.playbackRate = safeSpeed;
        await before.play().catch(() => {});
      }
      setIsPlaying(true);
    }
  };

  const handleSeek = (nextTime: number) => {
    const before = beforeRef.current;
    const after = afterRef.current;
    if (hasEnhancedOutput && after) {
      after.currentTime = nextTime;
      if (before) {
        before.currentTime = mapAfterToBeforeTime(nextTime);
      }
    } else if (before) {
      before.currentTime = nextTime;
    }
    setCurrentTime(nextTime);
  };

  const handleRestart = () => {
    handleSeek(hasEnhancedOutput ? 0 : trimStart > 0 ? trimStart : 0);
  };

  const handleAfterTimeUpdate = () => {
    const before = beforeRef.current;
    const after = afterRef.current;
    if (!after) return;

    const t = after.currentTime;
    setCurrentTime(t);

    if (before) {
      const expectedBefore = mapAfterToBeforeTime(t);
      if (Math.abs(before.currentTime - expectedBefore) > 0.18 && !before.paused) {
        before.currentTime = expectedBefore;
      }
    }
  };

  const handleBeforeTimeUpdate = () => {
    if (hasEnhancedOutput) return;
    const before = beforeRef.current;
    if (!before) return;
    const t = before.currentTime;
    setCurrentTime(t);
    if (trimEnd > trimStart && t >= trimEnd) {
      before.currentTime = trimStart;
    }
  };

  const updateSplitFromClientX = (clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    setSplitPercent(Math.min(98, Math.max(2, pct)));
  };

  const handleFullscreen = () => {
    stageRef.current?.requestFullscreen?.().catch(() => {});
  };

  const effectiveClipPercent =
    viewMode === 'before' ? 0 : viewMode === 'after' ? 100 : splitPercent;

  const enhancedResLabel =
    hasEnhancedOutput && job
      ? `${job.outputWidth}×${job.outputHeight}`
      : null;

  // Responsive stage aspect ratio so 9:16 portrait reels & 1:1 square videos fit Android screens cleanly
  const isPortrait =
    aspectRatio === '9:16' ||
    (aspectRatio === 'original' && video.height > video.width);
  const isSquare =
    aspectRatio === '1:1' ||
    (aspectRatio === 'original' && video.width === video.height);

  const stageAspectClass = isPortrait
    ? 'w-full max-w-[380px] aspect-[9/16] max-h-[65vh] mx-auto'
    : isSquare
    ? 'w-full max-w-[480px] aspect-square max-h-[60vh] mx-auto'
    : 'aspect-video w-full';

  return (
    <div id="compare" className="flex flex-col rounded-xl border border-white/10 bg-[#10141F] overflow-hidden">
      {/* Top Viewport Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-300 min-w-0">
          <span className="font-medium text-white truncate max-w-[190px] sm:max-w-[260px]">
            {video.originalName}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="font-mono tabular-nums text-slate-400">
            {video.width}×{video.height} ({video.qualityTier})
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="font-mono tabular-nums text-slate-400">
            {video.fps} fps
          </span>
          {enhancedResLabel && (
            <>
              <span aria-hidden="true" className="text-slate-600">→</span>
              <span className="font-mono tabular-nums font-semibold text-sky-400">
                {enhancedResLabel}
              </span>
            </>
          )}
        </div>

        {hasEnhancedOutput && (
          <div className="flex items-center gap-1 rounded-lg bg-[#080A10] p-1 border border-white/10">
            {(['split', 'after', 'before'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === mode
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {mode === 'split' ? 'Split' : mode === 'after' ? 'Enhanced' : 'Original'}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Video Stage */}
      <div className="w-full bg-[#05060A]">
        <div
          ref={stageRef}
          onClick={(e) => {
            if (!hasEnhancedOutput || viewMode !== 'split' || isDraggingSlider) return;
            if ((e.target as HTMLElement).closest('[data-slider-handle="true"]')) return;
            updateSplitFromClientX(e.clientX);
          }}
          className={`relative ${stageAspectClass} bg-[#05060A] select-none overflow-hidden`}
        >
          {/* Original Source Video Layer */}
          <video
            ref={beforeRef}
            src={video.previewUrl}
            preload="metadata"
            playsInline
            loop
            muted={isMuted || (hasEnhancedOutput && viewMode === 'after')}
            onLoadedMetadata={(e) => {
              setPreviewError(false);
              if (!hasEnhancedOutput) {
                setDuration(e.currentTarget.duration || video.durationSec);
              }
            }}
            onError={() => setPreviewError(true)}
            onTimeUpdate={handleBeforeTimeUpdate}
            onEnded={() => {
              if (!hasEnhancedOutput) setIsPlaying(false);
            }}
            className="h-full w-full object-contain"
          />

          {previewError && !hasEnhancedOutput && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#080A10]/90 p-6 text-center">
              <div className="max-w-sm space-y-1.5">
                <p className="font-display text-sm font-semibold text-white">
                  Original codec requires MP4 conversion for browser playback
                </p>
                <p className="text-xs text-slate-400">
                  Your file ({video.width}×{video.height} · {video.codec.toUpperCase()}) is safely
                  uploaded. Click Ultra Fast Enhance below to generate a universal HD/4K MP4.
                </p>
              </div>
            </div>
          )}

          {/* Real FFmpeg Enhanced Video Layer (Synchronized + Clipped) */}
          {hasEnhancedOutput && job?.outputUrl && (
            <video
              ref={afterRef}
              src={job.outputUrl}
              preload="metadata"
              playsInline
              loop
              muted={isMuted || viewMode !== 'after'}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration || video.durationSec);
              }}
              onTimeUpdate={handleAfterTimeUpdate}
              onEnded={() => setIsPlaying(false)}
              style={{
                clipPath: `inset(0 ${100 - effectiveClipPercent}% 0 0)`,
              }}
              className="pointer-events-none absolute inset-0 h-full w-full object-contain"
            />
          )}

          {/* Live Text Overlay Preview when not yet burned in */}
          {!hasEnhancedOutput && overlayText.trim().length > 0 && (
            <div
              className={`pointer-events-none absolute inset-x-6 flex justify-center ${
                textPosition === 'top'
                  ? 'top-6'
                  : textPosition === 'center'
                  ? 'top-1/2 -translate-y-1/2'
                  : 'bottom-8'
              }`}
            >
              <span className="rounded bg-black/65 px-3 py-1.5 text-center font-display text-base font-bold text-white shadow-lg sm:text-xl">
                {overlayText}
              </span>
            </div>
          )}

          {/* Before / After Corner Labels with Contrast Scrims */}
          {hasEnhancedOutput && (
            <>
              <div className="pointer-events-none absolute top-3 left-3 rounded bg-black/75 px-2.5 py-1 text-xs font-medium text-sky-300">
                Enhanced {job?.outputWidth && job.outputWidth >= 3800 ? '4K' : `${job?.outputHeight}p`}
              </div>
              <div className="pointer-events-none absolute top-3 right-3 rounded bg-black/75 px-2.5 py-1 text-xs font-medium text-slate-300">
                Original {video.qualityTier}
              </div>
            </>
          )}

          {/* Interactive 44px Touch-Friendly Split Comparison Handle */}
          {hasEnhancedOutput && viewMode === 'split' && (
            <div
              data-slider-handle="true"
              role="slider"
              aria-label="Before and after comparison slider"
              aria-valuemin={2}
              aria-valuemax={98}
              aria-valuenow={Math.round(splitPercent)}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setSplitPercent((p) => Math.max(2, p - 4));
                if (e.key === 'ArrowRight') setSplitPercent((p) => Math.min(98, p + 4));
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setIsDraggingSlider(true);
                updateSplitFromClientX(e.clientX);
              }}
              onPointerMove={(e) => {
                if (!isDraggingSlider) return;
                updateSplitFromClientX(e.clientX);
              }}
              onPointerUp={() => setIsDraggingSlider(false)}
              onPointerCancel={() => setIsDraggingSlider(false)}
              style={{ left: `${splitPercent}%` }}
              className="absolute inset-y-0 z-20 -ml-[22px] w-[44px] cursor-ew-resize touch-none flex items-center justify-center focus-visible:outline-none"
            >
              <div className="h-full w-0.5 bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.85)]" />
              <div className="absolute flex h-11 w-11 items-center justify-center rounded-full border-2 border-white bg-violet-600 text-white shadow-lg">
                <Columns2 className="h-4 w-4" aria-hidden="true" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Transport & Scrub Controls */}
      <div className="flex flex-col gap-2.5 border-t border-white/10 bg-[#0C0F18] px-4 py-3">
        <input
          type="range"
          aria-label="Seek video timeline"
          min={0}
          max={Math.max(0.5, duration)}
          step={0.05}
          value={currentTime}
          onChange={(e) => handleSeek(Number(e.target.value))}
          className="studio-slider w-full"
        />

        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={syncPlayState}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 transition-colors cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={handleRestart}
              aria-label="Restart playback"
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setIsMuted((m) => !m)}
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
            >
              {isMuted ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <span className="ml-1 font-mono text-xs text-slate-300 tabular-nums">
              {formatTimecode(currentTime)} / {formatTimecode(duration)}
            </span>
          </div>

          <button
            type="button"
            onClick={handleFullscreen}
            aria-label="Fullscreen comparison"
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
