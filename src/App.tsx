import React, { useEffect, useRef, useState } from 'react';
import { Check, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import { ComparisonViewport } from './components/ComparisonViewport';
import { ProcessingBar } from './components/ProcessingBar';
import { StudioSidebar } from './components/StudioSidebar';
import { TopBar } from './components/TopBar';
import { UploadHero } from './components/UploadHero';
import type {
  AiAnalysisResult,
  EnhancementOptions,
  LimitsInfo,
  ProcessingJob,
  ProcessingMode,
  VideoMetadata,
} from './types/studio';

function createDefaultOptions(videoId?: string): EnhancementOptions {
  return {
    processingMode: 'ultra_fast',
    oneClickAi: true,
    aiUpscale: true,
    aiDenoise: true,
    aiFaceRestore: true,
    aiColorCorrect: true,
    aiBackgroundEnhance: true,
    aiStabilize: false,
    targetResolution: '1080p',
    aspectRatio: 'original',
    fitMode: 'crop',
    previewOnly: false,
    trimStart: 0,
    trimEnd: 0,
    speed: 1,
    brightness: 0.02,
    contrast: 1.07,
    saturation: 1.08,
    sharpness: 0.55,
    denoiseStrength: 0.45,
    filterPreset: 'none',
    audioMode: 'keep',
    musicTrackId: 'none',
    musicVolume: 0.45,
    overlayText: '',
    textPosition: 'bottom',
    subtitlesSrt: '',
    mergeClipIds: videoId ? [videoId] : [],
    transition: 'fade',
  };
}

async function parseJsonResponse<T>(res: Response, fallbackMessage: string): Promise<T> {
  const raw = await res.text();
  let parsed: (T & { error?: string }) | null = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw) as T & { error?: string };
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    throw new Error(parsed?.error || `${fallbackMessage} (HTTP ${res.status})`);
  }
  if (!parsed) {
    throw new Error(`${fallbackMessage}: invalid response format from server.`);
  }
  return parsed;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sseRef = useRef<EventSource | null>(null);

  const [limits, setLimits] = useState<LimitsInfo | null>(null);
  const [video, setVideo] = useState<VideoMetadata | null>(null);
  const [mergeClips, setMergeClips] = useState<VideoMetadata[]>([]);
  const [options, setOptions] = useState<EnhancementOptions>(() => createDefaultOptions());
  const [aiAnalysis, setAiAnalysis] = useState<AiAnalysisResult | null>(null);
  const [job, setJob] = useState<ProcessingJob | null>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState('');
  const [sampleLoading, setSampleLoading] = useState<'street' | 'portrait' | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [uploadedAudioName, setUploadedAudioName] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/limits')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: LimitsInfo | null) => {
        if (data) setLimits(data);
      })
      .catch(() => {});

    return () => {
      sseRef.current?.close();
    };
  }, []);

  const uploadVideoFile = async (file: File): Promise<VideoMetadata> => {
    if (!file || file.size <= 0) {
      throw new Error('Selected video file is empty or unreadable.');
    }

    setUploadProgress(2);
    setUploadStage('Preparing upload session...');

    const initRes = await fetch('/api/videos/upload/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: file.name || 'video.mp4',
        fileSize: file.size,
        mimeType: file.type || 'video/mp4',
      }),
    });
    const { uploadId, chunkSizeBytes } = await parseJsonResponse<{
      uploadId: string;
      chunkSizeBytes: number;
    }>(initRes, 'Could not initialize video upload');

    const chunkSize = Math.max(512 * 1024, chunkSizeBytes || 2 * 1024 * 1024);
    let offset = 0;

    while (offset < file.size) {
      const end = Math.min(file.size, offset + chunkSize);
      const slice = file.slice(offset, end);

      let uploadedChunk = false;
      let lastErr: Error | null = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const chunkRes = await fetch('/api/videos/upload/chunk', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'x-upload-id': uploadId,
              'x-chunk-offset': String(offset),
            },
            body: slice,
          });
          await parseJsonResponse<{ ok: boolean; receivedBytes: number }>(
            chunkRes,
            'Chunk upload failed'
          );
          uploadedChunk = true;
          break;
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error('Network error uploading chunk.');
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, attempt * 450));
          }
        }
      }

      if (!uploadedChunk) {
        throw lastErr || new Error('Upload interrupted. Please check your connection and try again.');
      }

      offset = end;
      const pct = Math.min(94, Math.max(4, Math.round((offset / file.size) * 94)));
      setUploadProgress(pct);
      setUploadStage(`Uploading ${pct}%...`);
    }

    setUploadProgress(96);
    setUploadStage('Confirming upload & inspecting video...');

    const completeRes = await fetch('/api/videos/upload/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId }),
    });
    const metadata = await parseJsonResponse<VideoMetadata>(
      completeRes,
      'Upload verification failed'
    );

    if (!metadata.id || !metadata.uploadConfirmed) {
      throw new Error('Server could not confirm the uploaded video file.');
    }

    setUploadProgress(100);
    setUploadStage('Ready');
    return metadata;
  };

  const applyPrimaryVideo = (nextVideo: VideoMetadata) => {
    sseRef.current?.close();
    setVideo(nextVideo);
    setMergeClips([nextVideo]);
    setOptions({
      ...createDefaultOptions(nextVideo.id),
      trimEnd: nextVideo.durationSec,
    });
    setAiAnalysis(null);
    setJob(null);
    setErrorBanner(null);
  };

  const handlePrimaryFileSelected = async (file: File) => {
    setErrorBanner(null);
    setIsUploading(true);
    setUploadProgress(0);
    setUploadStage('Starting upload...');
    try {
      const uploaded = await uploadVideoFile(file);
      applyPrimaryVideo(uploaded);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to upload video.');
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
      setUploadStage('');
    }
  };

  const handleLoadSample = async (variant: 'street' | 'portrait') => {
    setErrorBanner(null);
    setSampleLoading(variant);
    try {
      const res = await fetch('/api/videos/sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variant }),
      });
      const data = await parseJsonResponse<VideoMetadata>(res, 'Could not generate sample video');
      applyPrimaryVideo(data);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Sample load failed.');
    } finally {
      setSampleLoading(null);
    }
  };

  const handleAddMergeClip = async (file: File) => {
    setErrorBanner(null);
    setIsUploading(true);
    setUploadProgress(0);
    setUploadStage('Uploading additional clip...');
    try {
      const uploaded = await uploadVideoFile(file);
      setMergeClips((prev) => {
        const next = [...prev, uploaded];
        setOptions((opt) => ({ ...opt, mergeClipIds: next.map((c) => c.id) }));
        return next;
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to add clip.');
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
      setUploadStage('');
    }
  };

  const handleReorderMergeClip = (index: number, direction: -1 | 1) => {
    setMergeClips((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      setOptions((opt) => ({ ...opt, mergeClipIds: copy.map((c) => c.id) }));
      return copy;
    });
  };

  const handleRemoveMergeClip = (id: string) => {
    setMergeClips((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((c) => c.id !== id);
      setOptions((opt) => ({ ...opt, mergeClipIds: next.map((c) => c.id) }));
      return next;
    });
  };

  const handleUploadAudio = async (file: File) => {
    setErrorBanner(null);
    const formData = new FormData();
    formData.append('audio', file);
    try {
      const res = await fetch('/api/audio/upload', { method: 'POST', body: formData });
      const data = await parseJsonResponse<{ id: string; originalName: string }>(
        res,
        'Audio upload failed'
      );
      setUploadedAudioName(data.originalName || file.name);
      setOptions((prev) => ({
        ...prev,
        audioMode: 'mix_music',
        musicTrackId: 'uploaded',
        uploadedAudioId: data.id,
      }));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not upload audio file.');
    }
  };

  const handleRunAiAnalysis = async () => {
    if (!video) return;
    setErrorBanner(null);
    setIsAnalyzing(true);
    try {
      const res = await fetch(`/api/videos/${video.id}/analyze`, { method: 'POST' });
      const data = await parseJsonResponse<AiAnalysisResult>(res, 'AI analysis failed');
      setAiAnalysis(data);
      setOptions((prev) => ({
        ...prev,
        oneClickAi: true,
        aiUpscale: true,
        aiDenoise: data.suggestedSettings.aiDenoise,
        aiFaceRestore: data.suggestedSettings.aiFaceRestore,
        aiColorCorrect: data.suggestedSettings.aiColorCorrect,
        aiBackgroundEnhance: data.suggestedSettings.aiBackgroundEnhance,
        aiStabilize: data.suggestedSettings.aiStabilize,
        brightness: data.suggestedSettings.brightness,
        contrast: data.suggestedSettings.contrast,
        saturation: data.suggestedSettings.saturation,
        sharpness: data.suggestedSettings.sharpness,
        denoiseStrength: data.suggestedSettings.denoiseStrength,
        filterPreset: data.suggestedSettings.filterPreset,
        targetResolution: data.recommendedTarget,
        overlayText: prev.overlayText || '',
      }));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'AI analysis failed.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRunTranscribe = async () => {
    if (!video) return;
    setErrorBanner(null);
    setIsTranscribing(true);
    try {
      const res = await fetch(`/api/videos/${video.id}/transcribe`, { method: 'POST' });
      const data = await parseJsonResponse<{ srt: string }>(
        res,
        'Auto-caption transcription failed'
      );
      if (!data.srt || !data.srt.trim()) {
        setErrorBanner('No spoken dialogue was detected in the audio track.');
      } else {
        setOptions((prev) => ({ ...prev, subtitlesSrt: data.srt || '' }));
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not transcribe audio.');
    } finally {
      setIsTranscribing(false);
    }
  };

  const subscribeJobEvents = (jobId: string) => {
    sseRef.current?.close();
    const es = new EventSource(`/api/jobs/${jobId}/events`);
    sseRef.current = es;

    es.onmessage = (ev) => {
      try {
        const nextJob = JSON.parse(ev.data) as ProcessingJob;
        setJob(nextJob);
        if (
          nextJob.status === 'completed' ||
          nextJob.status === 'failed' ||
          nextJob.status === 'cancelled'
        ) {
          es.close();
          sseRef.current = null;
        }
      } catch {
        // Ignore malformed SSE message
      }
    };

    es.onerror = () => {
      es.close();
      sseRef.current = null;
      // Fallback polling if SSE connection drops
      const poll = setInterval(async () => {
        try {
          const r = await fetch(`/api/jobs/${jobId}`);
          if (!r.ok) {
            clearInterval(poll);
            return;
          }
          const latest = (await r.json()) as ProcessingJob;
          setJob(latest);
          if (
            latest.status === 'completed' ||
            latest.status === 'failed' ||
            latest.status === 'cancelled'
          ) {
            clearInterval(poll);
          }
        } catch {
          clearInterval(poll);
        }
      }, 1000);
    };
  };

  const handleSelectMode = (mode: ProcessingMode) => {
    setOptions((prev) => {
      if (mode === 'ultra_fast') {
        return {
          ...prev,
          processingMode: 'ultra_fast',
          previewOnly: false,
          targetResolution: prev.targetResolution === '4k' ? '1080p' : prev.targetResolution,
        };
      }
      if (mode === 'fast_preview') {
        return {
          ...prev,
          processingMode: 'fast_preview',
          previewOnly: true,
        };
      }
      return {
        ...prev,
        processingMode: 'high_quality_4k',
        previewOnly: false,
        targetResolution: '4k',
      };
    });
  };

  const handleRunEnhance = async (previewOnly: boolean, modeOverride?: ProcessingMode) => {
    if (!video) return;
    setErrorBanner(null);

    try {
      const effectiveMode: ProcessingMode =
        modeOverride ?? (previewOnly ? 'fast_preview' : options.processingMode);
      const payloadOptions: EnhancementOptions = {
        ...options,
        processingMode: effectiveMode,
        previewOnly,
        mergeClipIds: mergeClips.map((c) => c.id),
      };

      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: video.id, options: payloadOptions }),
      });

      const created = await parseJsonResponse<ProcessingJob>(
        res,
        'Could not start enhancement job'
      );

      setJob(created);
      subscribeJobEvents(created.jobId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start processing.');
    }
  };

  const handleCancelJob = async () => {
    if (!job) return;
    sseRef.current?.close();
    try {
      await fetch(`/api/jobs/${job.jobId}`, { method: 'DELETE' });
    } catch {
      // Ignore cancel error
    }
    setJob((prev) =>
      prev ? { ...prev, status: 'cancelled', stageLabel: 'Cancelled', etaSeconds: null } : null
    );
  };

  const isBusy =
    job !== null &&
    (job.status === 'queued' ||
      job.status === 'stabilizing_pass1' ||
      job.status === 'processing');

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#080A10] text-slate-100">
      <TopBar
        onPickVideo={() => fileInputRef.current?.click()}
        hasVideo={Boolean(video)}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm,.mkv,.avi,.3gp,.m4v"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handlePrimaryFileSelected(file);
          e.target.value = '';
        }}
      />

      <main className="flex-1">
        {errorBanner && (
          <div className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-6">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
              <span>{errorBanner}</span>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="text-xs font-semibold text-rose-100 hover:underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {!video ? (
          <UploadHero
            onFileSelected={handlePrimaryFileSelected}
            onPickVideo={() => fileInputRef.current?.click()}
            onLoadSample={handleLoadSample}
            isUploading={isUploading}
            uploadProgress={uploadProgress}
            uploadStage={uploadStage}
            sampleLoading={sampleLoading}
            limits={limits}
          />
        ) : (
          <section id="studio" className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
            {/* Compact Studio Header */}
            <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h1 className="font-display text-xl font-bold tracking-tight text-white sm:text-2xl">
                  KAPTAAN AI VIDEO ENHANCER
                </h1>
                <p className="text-xs text-slate-400 sm:text-sm">
                  One Click. Crystal Clear. Ultra HD 4K.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setOptions((prev) => ({
                      ...prev,
                      processingMode: 'high_quality_4k',
                      oneClickAi: true,
                      aiUpscale: true,
                      aiDenoise: true,
                      aiFaceRestore: true,
                      aiColorCorrect: true,
                      aiBackgroundEnhance: true,
                      targetResolution: '4k',
                      brightness: 0.02,
                      contrast: 1.07,
                      saturation: 1.08,
                      sharpness: 0.6,
                    }));
                  }}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-violet-500/40 bg-violet-600/15 px-3.5 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-600/25 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                  <span>One-Click 4K Preset</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/15 bg-[#10141F] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-white/30 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Load Different Video</span>
                </button>
              </div>
            </div>

            {/* Main 12-Column Responsive Studio Grid */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-8 space-y-5">
                <ComparisonViewport
                  video={video}
                  job={job}
                  trimStart={options.trimStart}
                  trimEnd={options.trimEnd}
                  speed={options.speed}
                  aspectRatio={options.aspectRatio}
                  overlayText={options.overlayText}
                  textPosition={options.textPosition}
                />

                <ProcessingBar
                  options={options}
                  job={job}
                  isBusy={isBusy}
                  onSelectMode={handleSelectMode}
                  onRunEnhance={handleRunEnhance}
                  onCancelJob={handleCancelJob}
                />
              </div>

              <div className="lg:col-span-4">
                <StudioSidebar
                  video={video}
                  mergeClips={mergeClips}
                  options={options}
                  aiAnalysis={aiAnalysis}
                  isAnalyzing={isAnalyzing}
                  isTranscribing={isTranscribing}
                  uploadedAudioName={uploadedAudioName}
                  onChange={(patch) => setOptions((prev) => ({ ...prev, ...patch }))}
                  onResetAdjustments={() =>
                    setOptions((prev) => ({
                      ...prev,
                      brightness: 0,
                      contrast: 1,
                      saturation: 1,
                      sharpness: 0.55,
                      denoiseStrength: 0.45,
                      filterPreset: 'none',
                    }))
                  }
                  onRunAiAnalysis={handleRunAiAnalysis}
                  onRunTranscribe={handleRunTranscribe}
                  onAddMergeClip={handleAddMergeClip}
                  onReorderMergeClip={handleReorderMergeClip}
                  onRemoveMergeClip={handleRemoveMergeClip}
                  onUploadAudio={handleUploadAudio}
                />
              </div>
            </div>
          </section>
        )}

        {/* Transparent Free Access & Technical Specifications */}
        <section
          id="limits"
          className="mx-auto max-w-[1440px] border-t border-white/10 px-4 py-12 sm:px-6"
        >
          <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
            <div className="space-y-2">
              <h2 className="font-display text-base font-semibold text-white">
                Genuine Server-Side Processing
              </h2>
              <p className="text-sm leading-relaxed text-slate-400">
                Every enhancement runs through a multi-stage FFmpeg pipeline—deblocking, 3D
                denoising, bilateral skin restoration, 2-pass VidStab motion stabilization,
                Spline36 4K upscaling, and Contrast Adaptive Sharpening—paired with AI scene
                diagnosis.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-white">
                  Free Access &amp; Privacy Limits
                </h2>
              </div>
              <ul className="space-y-1.5 text-sm text-slate-400">
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>All editing &amp; 4K export tools are free with zero watermarks</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    Max {limits?.maxFileSizeMb ?? 250} MB upload and{' '}
                    {limits?.maxDurationSec ?? 180}s per clip
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    Temporary files auto-delete in {limits?.tempRetentionMinutes ?? 25} minutes
                  </span>
                </li>
              </ul>
            </div>

            <div className="space-y-2">
              <h2 className="font-display text-base font-semibold text-white">
                Built for Mobile &amp; Slow Connections
              </h2>
              <p className="text-sm leading-relaxed text-slate-400">
                Use the 4-second Fast Preview mode to inspect real enhanced frames in seconds
                before rendering a full 4K MP4 with fast-start streaming metadata for Android,
                iPhone, and desktop browsers.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 bg-[#080A10] px-4 py-6 sm:px-6">
        <div className="mx-auto flex max-w-[1440px] flex-col items-start justify-between gap-2 text-xs text-slate-500 sm:flex-row sm:items-center">
          <span>KAPTAAN AI VIDEO ENHANCER — One Click. Crystal Clear. Ultra HD 4K.</span>
          <span>MP4 H.264 · Fast-Start Streaming · No Watermark</span>
        </div>
      </footer>
    </div>
  );
}
