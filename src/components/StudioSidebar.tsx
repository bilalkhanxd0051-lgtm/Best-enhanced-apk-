import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Captions,
  Loader2,
  Music,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AiAnalysisResult,
  AspectRatioOption,
  EnhancementOptions,
  FilterPreset,
  MusicTrackId,
  TargetResolution,
  TransitionType,
  VideoMetadata,
} from '../types/studio';

interface StudioSidebarProps {
  video: VideoMetadata;
  mergeClips: VideoMetadata[];
  options: EnhancementOptions;
  aiAnalysis: AiAnalysisResult | null;
  isAnalyzing: boolean;
  isTranscribing: boolean;
  uploadedAudioName: string | null;
  onChange: (patch: Partial<EnhancementOptions>) => void;
  onResetAdjustments: () => void;
  onRunAiAnalysis: () => void;
  onRunTranscribe: () => void;
  onAddMergeClip: (file: File) => void;
  onReorderMergeClip: (index: number, direction: -1 | 1) => void;
  onRemoveMergeClip: (id: string) => void;
  onUploadAudio: (file: File) => void;
}

type StudioTab = 'ai' | 'trim' | 'color' | 'audio';

function formatSec(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${rem}`;
}

export const StudioSidebar: React.FC<StudioSidebarProps> = ({
  video,
  mergeClips,
  options,
  aiAnalysis,
  isAnalyzing,
  isTranscribing,
  uploadedAudioName,
  onChange,
  onResetAdjustments,
  onRunAiAnalysis,
  onRunTranscribe,
  onAddMergeClip,
  onReorderMergeClip,
  onRemoveMergeClip,
  onUploadAudio,
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>('ai');
  const mergeFileRef = useRef<HTMLInputElement | null>(null);
  const audioFileRef = useRef<HTMLInputElement | null>(null);

  const toggleItems: Array<{
    key: keyof Pick<
      EnhancementOptions,
      | 'aiUpscale'
      | 'aiDenoise'
      | 'aiFaceRestore'
      | 'aiColorCorrect'
      | 'aiBackgroundEnhance'
      | 'aiStabilize'
    >;
    label: string;
    detail: string;
  }> = [
    {
      key: 'aiUpscale',
      label: 'AI Super-Sampling Upscale',
      detail: 'Lanczos / SIMD upscaling + contrast adaptive sharpen',
    },
    {
      key: 'aiDenoise',
      label: 'AI Noise & Grain Removal',
      detail: 'Deblocking + spatial-temporal denoise',
    },
    {
      key: 'aiFaceRestore',
      label: 'AI Face & Skin Restoration',
      detail: 'Edge-preserving skin clarity & warm midtone balance',
    },
    {
      key: 'aiColorCorrect',
      label: 'AI Lighting & Color Balance',
      detail: 'Dynamic exposure, contrast & true-tone curve',
    },
    {
      key: 'aiBackgroundEnhance',
      label: 'AI Background Sharpness',
      detail: 'Restores scenery clarity without haloing',
    },
    {
      key: 'aiStabilize',
      label: 'AI Video Stabilization',
      detail: 'Fast deshake or 2-pass VidStab motion correction',
    },
  ];

  const effectiveTrimEnd =
    options.trimEnd > options.trimStart ? options.trimEnd : video.durationSec;

  return (
    <aside
      id="editor"
      className="flex flex-col rounded-xl border border-white/10 bg-[#10141F] overflow-hidden"
    >
      {/* Segmented Studio Inspector Tabs */}
      <div className="grid grid-cols-4 border-b border-white/10 bg-[#0C0F18] p-1 gap-1">
        {(
          [
            { id: 'ai', label: 'AI & 4K' },
            { id: 'trim', label: 'Edit' },
            { id: 'color', label: 'Color' },
            { id: 'audio', label: 'Audio' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`min-h-[44px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === tab.id
                ? 'bg-violet-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="p-4 sm:p-5 space-y-6">
        {/* TAB 1: AI & EXPORT */}
        {activeTab === 'ai' && (
          <div className="space-y-6">
            {/* One-Click Gemini AI Frame Analysis */}
            <div className="space-y-3 border-b border-white/10 pb-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-semibold text-white">
                    Smart AI Scene Diagnosis
                  </h3>
                  <p className="text-xs text-slate-400">
                    Inspects keyframes to calibrate optimal restoration
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={isAnalyzing}
                onClick={onRunAiAnalysis}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-violet-500/40 bg-violet-600/15 px-4 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-600/25 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {isAnalyzing ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4 text-sky-400" aria-hidden="true" />
                )}
                <span>
                  {isAnalyzing ? 'Analyzing frames...' : 'AI Auto-Analyze & Calibrate'}
                </span>
              </button>

              {aiAnalysis && (
                <div className="space-y-2 rounded-lg bg-[#161B29] p-3.5 text-xs text-slate-300">
                  <p className="font-medium text-white">{aiAnalysis.sceneSummary}</p>
                  <p className="text-slate-400">{aiAnalysis.lightingAssessment}</p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-sky-300">
                    <span>Noise: {aiAnalysis.noiseLevel}</span>
                    <span aria-hidden="true">·</span>
                    <span>Blur: {aiAnalysis.blurLevel}</span>
                    <span aria-hidden="true">·</span>
                    <span>Faces: {aiAnalysis.detectedFaces ? 'yes' : 'none'}</span>
                  </div>
                  <p className="text-slate-300 pt-1 border-t border-white/10">
                    {aiAnalysis.autoEditNote}
                  </p>
                </div>
              )}
            </div>

            {/* AI Restoration Modules */}
            <div className="space-y-3 border-b border-white/10 pb-5">
              <h3 className="font-display text-sm font-semibold text-white">
                AI Restoration Modules
              </h3>
              <div className="divide-y divide-white/5">
                {toggleItems.map((item) => {
                  const checked = options[item.key];
                  return (
                    <label
                      key={item.key}
                      className="flex items-center justify-between gap-3 py-2.5 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-200">
                          {item.label}
                        </div>
                        <div className="text-xs text-slate-400">{item.detail}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          onChange({ [item.key]: e.target.checked } as Partial<EnhancementOptions>)
                        }
                        className="h-5 w-5 shrink-0 accent-violet-600 cursor-pointer"
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Export Resolution & Aspect Ratio */}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Export Resolution
                </label>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                  {(
                    [
                      { id: '720p', label: '720p' },
                      { id: '1080p', label: '1080p' },
                      { id: '2k', label: '2K' },
                      { id: '4k', label: '4K UHD' },
                      { id: 'original', label: 'Orig' },
                    ] as Array<{ id: TargetResolution; label: string }>
                  ).map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => onChange({ targetResolution: res.id })}
                      className={`min-h-[38px] rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        options.targetResolution === res.id
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-[#161B29] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {res.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Aspect Ratio Format
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'original', label: 'Original' },
                      { id: '16:9', label: '16:9' },
                      { id: '9:16', label: '9:16' },
                      { id: '1:1', label: '1:1' },
                    ] as Array<{ id: AspectRatioOption; label: string }>
                  ).map((ar) => (
                    <button
                      key={ar.id}
                      type="button"
                      onClick={() => onChange({ aspectRatio: ar.id })}
                      className={`min-h-[38px] rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        options.aspectRatio === ar.id
                          ? 'border-violet-400 bg-violet-600/25 text-white'
                          : 'border-white/10 bg-[#161B29] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {ar.label}
                    </button>
                  ))}
                </div>
              </div>

              {options.aspectRatio !== 'original' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-2">
                    Resize Framing
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onChange({ fitMode: 'crop' })}
                      className={`min-h-[38px] rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        options.fitMode === 'crop'
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-[#161B29] text-slate-300'
                      }`}
                    >
                      Crop to Fill
                    </button>
                    <button
                      type="button"
                      onClick={() => onChange({ fitMode: 'pad' })}
                      className={`min-h-[38px] rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        options.fitMode === 'pad'
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-[#161B29] text-slate-300'
                      }`}
                    >
                      Preserve Frame (Pad)
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: TRIM, SPEED & MERGE */}
        {activeTab === 'trim' && (
          <div className="space-y-6">
            <div className="space-y-4 border-b border-white/10 pb-5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-white">
                  Trim &amp; Cut
                </h3>
                <span className="font-mono text-xs tabular-nums text-sky-400">
                  {formatSec(options.trimStart)} – {formatSec(effectiveTrimEnd)}
                </span>
              </div>

              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-xs text-slate-400 mb-1">
                    <span>Start Time</span>
                    <span className="font-mono tabular-nums">{formatSec(options.trimStart)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, effectiveTrimEnd - 0.5)}
                    step={0.1}
                    value={options.trimStart}
                    onChange={(e) => onChange({ trimStart: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs text-slate-400 mb-1">
                    <span>End Time</span>
                    <span className="font-mono tabular-nums">{formatSec(effectiveTrimEnd)}</span>
                  </div>
                  <input
                    type="range"
                    min={Math.min(video.durationSec, options.trimStart + 0.5)}
                    max={video.durationSec}
                    step={0.1}
                    value={effectiveTrimEnd}
                    onChange={(e) => onChange({ trimEnd: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3 border-b border-white/10 pb-5">
              <h3 className="font-display text-sm font-semibold text-white">
                Slow Motion &amp; Speed
              </h3>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                {[0.5, 0.75, 1, 1.25, 1.5, 2].map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => onChange({ speed: spd })}
                    className={`min-h-[38px] rounded-lg border px-2 py-1.5 font-mono text-xs font-semibold tabular-nums cursor-pointer ${
                      options.speed === spd
                        ? 'border-violet-400 bg-violet-600/25 text-white'
                        : 'border-white/10 bg-[#161B29] text-slate-300'
                    }`}
                  >
                    {spd}×
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-white">
                  Merge Multiple Videos
                </h3>
                <button
                  type="button"
                  onClick={() => mergeFileRef.current?.click()}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 bg-[#161B29] px-2.5 py-1 text-xs font-medium text-sky-300 hover:border-sky-400/50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Clip</span>
                </button>
                <input
                  ref={mergeFileRef}
                  type="file"
                  accept="video/*,.mp4,.mov,.webm,.mkv,.avi,.3gp,.m4v"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onAddMergeClip(file);
                    e.target.value = '';
                  }}
                />
              </div>

              <div className="space-y-2">
                {mergeClips.map((clip, idx) => (
                  <div
                    key={clip.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#161B29] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-white">
                        {idx + 1}. {clip.originalName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {clip.width}×{clip.height} · {clip.durationSec}s
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onReorderMergeClip(idx, -1)}
                        aria-label="Move clip up"
                        className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === mergeClips.length - 1}
                        onClick={() => onReorderMergeClip(idx, 1)}
                        aria-label="Move clip down"
                        className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      {mergeClips.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onRemoveMergeClip(clip.id)}
                          aria-label="Remove clip"
                          className="p-1.5 text-rose-400 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {mergeClips.length > 1 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Clip Transition
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        { id: 'fade', label: 'Fade' },
                        { id: 'dissolve', label: 'Dissolve' },
                        { id: 'wipeleft', label: 'Wipe' },
                        { id: 'cut', label: 'Cut' },
                      ] as Array<{ id: TransitionType; label: string }>
                    ).map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => onChange({ transition: tr.id })}
                        className={`min-h-[36px] rounded-lg border px-2 py-1 text-xs font-medium cursor-pointer ${
                          options.transition === tr.id
                            ? 'border-sky-400 bg-sky-500/20 text-white'
                            : 'border-white/10 bg-[#161B29] text-slate-300'
                        }`}
                      >
                        {tr.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: COLOR & LOOK */}
        {activeTab === 'color' && (
          <div className="space-y-6">
            <div className="space-y-3 border-b border-white/10 pb-5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-white">
                  Cinematic Filter Looks
                </h3>
                <button
                  type="button"
                  onClick={onResetAdjustments}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'none', label: 'Natural True' },
                    { id: 'cinema_warm', label: 'Warm Cinema' },
                    { id: 'crisp_daylight', label: 'Crisp Daylight' },
                    { id: 'midnight_blue', label: 'Midnight Blue' },
                    { id: 'vivid_pop', label: 'Vivid Pop' },
                    { id: 'film_matte', label: 'Film Matte' },
                  ] as Array<{ id: FilterPreset; label: string }>
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onChange({ filterPreset: preset.id })}
                    className={`min-h-[40px] rounded-lg border px-3 py-2 text-xs font-medium text-left transition-colors cursor-pointer ${
                      options.filterPreset === preset.id
                        ? 'border-violet-400 bg-violet-600/25 text-white'
                        : 'border-white/10 bg-[#161B29] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <SlidersHorizontal className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <span>Manual Precision Grading</span>
              </div>

              {[
                {
                  label: 'Brightness',
                  key: 'brightness' as const,
                  min: -0.25,
                  max: 0.25,
                  step: 0.01,
                  fmt: (v: number) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`,
                },
                {
                  label: 'Contrast',
                  key: 'contrast' as const,
                  min: 0.75,
                  max: 1.4,
                  step: 0.02,
                  fmt: (v: number) => `${v.toFixed(2)}×`,
                },
                {
                  label: 'Saturation',
                  key: 'saturation' as const,
                  min: 0.5,
                  max: 1.6,
                  step: 0.02,
                  fmt: (v: number) => `${v.toFixed(2)}×`,
                },
                {
                  label: 'Adaptive Sharpness',
                  key: 'sharpness' as const,
                  min: 0,
                  max: 0.95,
                  step: 0.05,
                  fmt: (v: number) => `${Math.round(v * 100)}%`,
                },
                {
                  label: 'Denoise Strength',
                  key: 'denoiseStrength' as const,
                  min: 0,
                  max: 1,
                  step: 0.05,
                  fmt: (v: number) => `${Math.round(v * 100)}%`,
                },
              ].map((ctrl) => (
                <div key={ctrl.key}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">{ctrl.label}</span>
                    <span className="font-mono tabular-nums text-sky-300">
                      {ctrl.fmt(options[ctrl.key])}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={ctrl.min}
                    max={ctrl.max}
                    step={ctrl.step}
                    value={options[ctrl.key]}
                    onChange={(e) =>
                      onChange({ [ctrl.key]: Number(e.target.value) } as Partial<EnhancementOptions>)
                    }
                    className="studio-slider w-full"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: AUDIO, MUSIC & SUBTITLES */}
        {activeTab === 'audio' && (
          <div className="space-y-6">
            {/* Audio & Music */}
            <div className="space-y-3 border-b border-white/10 pb-5">
              <div className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                <Music className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <span>Audio &amp; Music Track</span>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'keep', label: 'Keep Original' },
                    { id: 'mute', label: 'Remove Audio' },
                    { id: 'mix_music', label: 'Add Music' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        audioMode: mode.id,
                        musicTrackId:
                          mode.id === 'mix_music' && options.musicTrackId === 'none'
                            ? 'ambient_synth'
                            : options.musicTrackId,
                      })
                    }
                    className={`min-h-[38px] rounded-lg border px-2 py-1.5 text-xs font-medium cursor-pointer ${
                      options.audioMode === mode.id
                        ? 'border-violet-400 bg-violet-600/25 text-white'
                        : 'border-white/10 bg-[#161B29] text-slate-300'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              {options.audioMode === 'mix_music' && (
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'ambient_synth', label: 'Ambient Synth' },
                        { id: 'cinematic_pulse', label: 'Cinematic Pulse' },
                        { id: 'lofi_chill', label: 'Lo-Fi Chill' },
                        { id: 'uploaded', label: uploadedAudioName ? 'Custom Audio' : 'Upload MP3' },
                      ] as Array<{ id: MusicTrackId; label: string }>
                    ).map((trk) => (
                      <button
                        key={trk.id}
                        type="button"
                        onClick={() => {
                          if (trk.id === 'uploaded') {
                            audioFileRef.current?.click();
                          } else {
                            onChange({ musicTrackId: trk.id });
                          }
                        }}
                        className={`min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium truncate cursor-pointer ${
                          options.musicTrackId === trk.id
                            ? 'border-sky-400 bg-sky-500/20 text-white'
                            : 'border-white/10 bg-[#161B29] text-slate-300'
                        }`}
                      >
                        {trk.label}
                      </button>
                    ))}
                  </div>
                  <input
                    ref={audioFileRef}
                    type="file"
                    accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onUploadAudio(file);
                      e.target.value = '';
                    }}
                  />
                  {uploadedAudioName && options.musicTrackId === 'uploaded' && (
                    <div className="text-xs text-sky-300 truncate">
                      Track: {uploadedAudioName}
                    </div>
                  )}
                  <div>
                    <div className="flex justify-between text-xs text-slate-400 mb-1">
                      <span>Music Volume</span>
                      <span className="font-mono tabular-nums">
                        {Math.round(options.musicVolume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={options.musicVolume}
                      onChange={(e) => onChange({ musicVolume: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Text Overlay */}
            <div className="space-y-3 border-b border-white/10 pb-5">
              <h3 className="font-display text-sm font-semibold text-white">
                Title &amp; Text Overlay
              </h3>
              <input
                type="text"
                maxLength={120}
                placeholder="Add title or caption burned into export..."
                value={options.overlayText}
                onChange={(e) => onChange({ overlayText: e.target.value })}
                className="w-full rounded-lg border border-white/15 bg-[#080A10] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
              <div className="grid grid-cols-3 gap-1.5">
                {(['top', 'center', 'bottom'] as const).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => onChange({ textPosition: pos })}
                    className={`min-h-[36px] rounded-lg border px-2 py-1 text-xs font-medium capitalize cursor-pointer ${
                      options.textPosition === pos
                        ? 'border-violet-400 bg-violet-600/25 text-white'
                        : 'border-white/10 bg-[#161B29] text-slate-300'
                    }`}
                  >
                    {pos}
                  </button>
                ))}
              </div>
            </div>

            {/* Subtitles */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                  <Captions className="h-4 w-4 text-violet-400" aria-hidden="true" />
                  <span>Subtitles (.SRT)</span>
                </div>
                <button
                  type="button"
                  disabled={isTranscribing || !video.hasAudio}
                  onClick={onRunTranscribe}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-600/15 px-2.5 py-1 text-xs font-medium text-violet-200 hover:bg-violet-600/25 disabled:opacity-45 cursor-pointer"
                >
                  {isTranscribing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isTranscribing ? 'Transcribing...' : 'AI Auto-Captions'}</span>
                </button>
              </div>
              <textarea
                rows={4}
                placeholder={'1\n00:00:00,500 --> 00:00:03,000\nYour subtitle line here'}
                value={options.subtitlesSrt}
                onChange={(e) => onChange({ subtitlesSrt: e.target.value })}
                className="w-full rounded-lg border border-white/15 bg-[#080A10] px-3 py-2 font-mono text-xs text-slate-200 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
