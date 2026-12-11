export type QualityTier = '144p' | '240p' | '360p' | '480p' | '720p' | '1080p' | '2K' | '4K';

export type TargetResolution = 'original' | '720p' | '1080p' | '2k' | '4k';

export type AspectRatioOption = 'original' | '16:9' | '9:16' | '1:1';

export type FitMode = 'crop' | 'pad';

export type FilterPreset =
  | 'none'
  | 'cinema_warm'
  | 'crisp_daylight'
  | 'midnight_blue'
  | 'vivid_pop'
  | 'film_matte';

export type AudioMode = 'keep' | 'mute' | 'mix_music';

export type MusicTrackId = 'none' | 'ambient_synth' | 'cinematic_pulse' | 'lofi_chill' | 'uploaded';

export type TransitionType = 'cut' | 'fade' | 'wipeleft' | 'dissolve';

export type TextPosition = 'top' | 'center' | 'bottom';

export type ProcessingMode = 'ultra_fast' | 'fast_preview' | 'high_quality_4k';

export interface VideoMetadata {
  id: string;
  originalName: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  codec: string;
  bitrateKbps: number;
  hasAudio: boolean;
  qualityTier: QualityTier;
  previewUrl: string;
  uploadConfirmed?: boolean;
  createdAt: number;
  expiresAt: number;
}

export interface AiAnalysisResult {
  sceneSummary: string;
  lightingAssessment: string;
  detectedFaces: boolean;
  noiseLevel: 'low' | 'moderate' | 'high';
  blurLevel: 'sharp' | 'soft' | 'motion_blurred';
  compressionArtifacts: 'none' | 'moderate' | 'severe';
  recommendedTarget: '1080p' | '2k' | '4k';
  autoEditNote: string;
  suggestedTitle: string;
  suggestedSettings: {
    aiDenoise: boolean;
    aiFaceRestore: boolean;
    aiColorCorrect: boolean;
    aiBackgroundEnhance: boolean;
    aiStabilize: boolean;
    brightness: number;
    contrast: number;
    saturation: number;
    sharpness: number;
    denoiseStrength: number;
    filterPreset: FilterPreset;
  };
}

export interface EnhancementOptions {
  processingMode: ProcessingMode;
  oneClickAi: boolean;
  aiUpscale: boolean;
  aiDenoise: boolean;
  aiFaceRestore: boolean;
  aiColorCorrect: boolean;
  aiBackgroundEnhance: boolean;
  aiStabilize: boolean;
  targetResolution: TargetResolution;
  aspectRatio: AspectRatioOption;
  fitMode: FitMode;
  previewOnly: boolean;
  trimStart: number;
  trimEnd: number;
  speed: number;
  brightness: number;
  contrast: number;
  saturation: number;
  sharpness: number;
  denoiseStrength: number;
  filterPreset: FilterPreset;
  audioMode: AudioMode;
  musicTrackId: MusicTrackId;
  uploadedAudioId?: string;
  musicVolume: number;
  overlayText: string;
  textPosition: TextPosition;
  subtitlesSrt: string;
  mergeClipIds: string[];
  transition: TransitionType;
}

export type JobStatus =
  | 'queued'
  | 'stabilizing_pass1'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ProcessingJob {
  jobId: string;
  videoId: string;
  status: JobStatus;
  progress: number;
  etaSeconds: number | null;
  stageLabel: string;
  outputWidth: number;
  outputHeight: number;
  outputSizeBytes: number | null;
  outputUrl: string | null;
  downloadUrl: string | null;
  previewOnly: boolean;
  error: string | null;
  createdAt: number;
  completedAt: number | null;
  expiresAt: number;
}

export interface LimitsInfo {
  maxFileSizeMb: number;
  maxDurationSec: number;
  tempRetentionMinutes: number;
  watermark: false;
  freeTier: true;
}
