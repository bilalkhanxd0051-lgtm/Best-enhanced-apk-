import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AspectRatioOption,
  EnhancementOptions,
  FilterPreset,
  MusicTrackId,
  QualityTier,
  TargetResolution,
  VideoMetadata,
} from '../src/types/studio.ts';
import {
  audioStore,
  jobStore,
  MAX_DURATION_SEC,
  newId,
  OUTPUTS_DIR,
  safeUnlink,
  SCRATCH_DIR,
  TEMP_TTL_MS,
  UPLOADS_DIR,
  videoStore,
  type StoredJob,
  type StoredVideo,
} from './storage.ts';

const execFileAsync = promisify(execFile);

const FONT_PATH = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

function escapeFilterValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export function classifyQualityTier(width: number, height: number): QualityTier {
  const shortEdge = Math.min(width, height);
  if (shortEdge <= 180) return '144p';
  if (shortEdge <= 280) return '240p';
  if (shortEdge <= 400) return '360p';
  if (shortEdge <= 540) return '480p';
  if (shortEdge <= 800) return '720p';
  if (shortEdge <= 1150) return '1080p';
  if (shortEdge <= 1600) return '2K';
  return '4K';
}

export async function probeVideoFile(filePath: string): Promise<{
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  codec: string;
  bitrateKbps: number;
  hasAudio: boolean;
}> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: 15000 }
  );

  const info = JSON.parse(stdout) as {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      avg_frame_rate?: string;
      duration?: string;
      bit_rate?: string;
    }>;
    format?: {
      duration?: string;
      bit_rate?: string;
    };
  };

  const vStream = info.streams?.find((s) => s.codec_type === 'video');
  if (!vStream || !vStream.width || !vStream.height) {
    throw new Error('No valid video stream found in the uploaded file.');
  }

  const hasAudio = Boolean(info.streams?.some((s) => s.codec_type === 'audio'));

  let fps = 30;
  const rawRate = vStream.avg_frame_rate || vStream.r_frame_rate || '30/1';
  const [num, den] = rawRate.split('/').map(Number);
  if (num > 0 && den > 0) {
    fps = Number((num / den).toFixed(2));
  } else if (Number(rawRate) > 0) {
    fps = Number(Number(rawRate).toFixed(2));
  }

  const durationSec = Number(
    Number(vStream.duration || info.format?.duration || 0).toFixed(2)
  );
  const rawBitrate = Number(vStream.bit_rate || info.format?.bit_rate || 0);
  const bitrateKbps = rawBitrate > 0 ? Math.round(rawBitrate / 1000) : 0;

  return {
    width: vStream.width,
    height: vStream.height,
    fps: Math.min(120, Math.max(1, fps)),
    durationSec,
    codec: (vStream.codec_name || 'unknown').toUpperCase(),
    bitrateKbps,
    hasAudio,
  };
}

let cachedHardwareEncoder: 'h264_nvenc' | 'h264_vaapi' | 'libx264' | null = null;

function detectVideoEncoder(): 'h264_nvenc' | 'h264_vaapi' | 'libx264' {
  if (cachedHardwareEncoder) return cachedHardwareEncoder;
  try {
    if (fs.existsSync('/dev/nvidia0')) {
      cachedHardwareEncoder = 'h264_nvenc';
      return cachedHardwareEncoder;
    }
    if (fs.existsSync('/dev/dri/renderD128')) {
      cachedHardwareEncoder = 'h264_vaapi';
      return cachedHardwareEncoder;
    }
  } catch {
    // Fallback to CPU libx264
  }
  cachedHardwareEncoder = 'libx264';
  return cachedHardwareEncoder;
}

export async function registerUploadedVideo(
  filePath: string,
  originalName: string
): Promise<StoredVideo> {
  if (!fs.existsSync(filePath)) {
    throw new Error('Uploaded file could not be verified on server storage.');
  }

  const stat = fs.statSync(filePath);
  if (stat.size <= 0) {
    safeUnlink(filePath);
    throw new Error('Uploaded video file is empty (0 bytes).');
  }

  const probed = await probeVideoFile(filePath);

  if (probed.durationSec > MAX_DURATION_SEC) {
    safeUnlink(filePath);
    throw new Error(
      `Video is ${Math.round(probed.durationSec)}s long. Free processing supports clips up to ${MAX_DURATION_SEC}s.`
    );
  }

  const id = newId();
  const now = Date.now();
  const stored: StoredVideo = {
    id,
    originalName,
    sizeBytes: stat.size,
    durationSec: Math.max(0.5, probed.durationSec || 5),
    width: probed.width,
    height: probed.height,
    fps: probed.fps,
    codec: probed.codec,
    bitrateKbps: probed.bitrateKbps,
    hasAudio: probed.hasAudio,
    qualityTier: classifyQualityTier(probed.width, probed.height),
    previewUrl: `/api/videos/${id}/stream`,
    uploadConfirmed: true,
    createdAt: now,
    expiresAt: now + TEMP_TTL_MS,
    filePath,
  };

  videoStore.set(id, stored);
  return stored;
}

export async function createSampleVideo(
  variant: 'street' | 'portrait'
): Promise<StoredVideo> {
  const imagesDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
  const files = fs.existsSync(imagesDir) ? fs.readdirSync(imagesDir) : [];
  const prefix = variant === 'portrait' ? 'sample_portrait_studio_' : 'sample_cinema_street_';
  const match = files.find((f) => f.startsWith(prefix) && f.endsWith('.jpg'));
  if (!match) {
    throw new Error('Sample source asset not found.');
  }

  const srcImage = path.resolve(imagesDir, match);
  const outPath = path.resolve(UPLOADS_DIR, `${newId()}.mp4`);

  // Render a genuine 360p compressed, slightly noisy & handheld-jittered sample clip
  // so users can test real AI restoration & 4K upscaling immediately.
  const vf =
    "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,zoompan=z='min(zoom+0.0012,1.18)':x='iw/2-(iw/zoom/2)+sin(on/4)*8':y='ih/2-(ih/zoom/2)+cos(on/5)*6':d=144:s=640x360:fps=24,noise=alls=14:allf=t";

  const af =
    variant === 'portrait'
      ? 'aevalsrc=0.05*sin(2*PI*220*t)+0.03*sin(2*PI*330*t):d=6'
      : 'aevalsrc=0.04*sin(2*PI*146.83*t)+0.03*sin(2*PI*220*t):d=6';

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-loop',
      '1',
      '-i',
      srcImage,
      '-f',
      'lavfi',
      '-i',
      af,
      '-vf',
      vf,
      '-t',
      '6',
      '-c:v',
      'libx264',
      '-b:v',
      '260k',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-movflags',
      '+faststart',
      outPath,
    ],
    { timeout: 30000 }
  );

  const label =
    variant === 'portrait'
      ? 'Studio_Portrait_Sample_360p.mp4'
      : 'Rainy_Street_Sample_360p.mp4';

  return registerUploadedVideo(outPath, label);
}

export function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  targetResolution: TargetResolution,
  aspectRatio: AspectRatioOption
): { width: number; height: number } {
  const makeEven = (n: number) => Math.max(2, Math.round(n / 2) * 2);

  if (aspectRatio === 'original') {
    const isPortrait = srcHeight > srcWidth;
    const ratio = srcWidth / srcHeight;

    let longEdge: number;
    switch (targetResolution) {
      case '720p':
        longEdge = 1280;
        break;
      case '1080p':
        longEdge = 1920;
        break;
      case '2k':
        longEdge = 2560;
        break;
      case '4k':
        longEdge = 3840;
        break;
      case 'original':
      default:
        return { width: makeEven(srcWidth), height: makeEven(srcHeight) };
    }

    if (isPortrait) {
      const h = makeEven(longEdge);
      const w = makeEven(h * ratio);
      return { width: w, height: h };
    }
    const w = makeEven(longEdge);
    const h = makeEven(w / ratio);
    return { width: w, height: h };
  }

  const baseLong =
    targetResolution === '720p'
      ? 1280
      : targetResolution === '1080p'
      ? 1920
      : targetResolution === '2k'
      ? 2560
      : targetResolution === '4k'
      ? 3840
      : Math.max(srcWidth, srcHeight, 1280);

  if (aspectRatio === '16:9') {
    return { width: makeEven(baseLong), height: makeEven((baseLong * 9) / 16) };
  }
  if (aspectRatio === '9:16') {
    return { width: makeEven((baseLong * 9) / 16), height: makeEven(baseLong) };
  }
  // 1:1
  const sq =
    targetResolution === '4k'
      ? 2160
      : targetResolution === '2k'
      ? 1440
      : targetResolution === '1080p'
      ? 1080
      : 720;
  return { width: makeEven(sq), height: makeEven(sq) };
}

function buildFilterLook(preset: FilterPreset): string[] {
  switch (preset) {
    case 'cinema_warm':
      return ['colorbalance=rs=0.05:gs=0.01:bs=-0.06:rm=0.04:bm=-0.04'];
    case 'crisp_daylight':
      return ['colorbalance=rs=-0.02:gs=0.02:bs=0.05:rh=0.02:bh=0.04'];
    case 'midnight_blue':
      return ['colorbalance=rs=-0.06:gs=0.0:bs=0.09:rm=-0.03:bm=0.06'];
    case 'vivid_pop':
      return ['eq=saturation=1.22:contrast=1.08'];
    case 'film_matte':
      return ['curves=all=0/0.05 0.5/0.52 1/0.95', 'eq=saturation=0.92'];
    case 'none':
    default:
      return [];
  }
}

function buildAtempoChain(speed: number): string {
  const clamped = Math.min(2.0, Math.max(0.5, speed));
  if (Math.abs(clamped - 1) < 0.01) return '';
  return `atempo=${clamped.toFixed(2)}`;
}

async function generateBuiltinMusicTrack(
  trackId: MusicTrackId,
  durationSec: number,
  outPath: string
): Promise<void> {
  const dur = Math.max(2, Math.ceil(durationSec) + 1);
  let expr = '';
  if (trackId === 'ambient_synth') {
    expr =
      '0.16*sin(2*PI*220*t)*(0.7+0.3*sin(2*PI*0.25*t))+0.12*sin(2*PI*277.18*t)+0.10*sin(2*PI*329.63*t)+0.08*sin(2*PI*440*t)';
  } else if (trackId === 'cinematic_pulse') {
    expr =
      '0.18*sin(2*PI*110*t)*(0.5+0.5*sin(2*PI*2*t))+0.12*sin(2*PI*164.81*t)+0.10*sin(2*PI*220*t)';
  } else {
    // lofi_chill
    expr =
      '0.15*sin(2*PI*196*t)+0.12*sin(2*PI*246.94*t)+0.10*sin(2*PI*293.66*t)*(0.6+0.4*sin(2*PI*1.5*t))';
  }

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${expr}:d=${dur}`,
      '-c:a',
      'pcm_s16le',
      outPath,
    ],
    { timeout: 15000 }
  );
}

function spawnFfmpegWithProgress(
  args: string[],
  expectedDurationSec: number,
  job: StoredJob,
  progressStart: number,
  progressEnd: number,
  onProgress: (job: StoredJob) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const startTimeMs = Date.now();
    const proc = spawn('ffmpeg', ['-progress', 'pipe:1', '-nostats', ...args], {
      shell: false,
    });

    job.killProcess = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Ignore kill error
      }
    };

    let stderrTail = '';
    let stdoutBuf = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('out_time_us=')) {
          const us = Number(trimmed.slice('out_time_us='.length));
          if (Number.isFinite(us) && us >= 0 && expectedDurationSec > 0) {
            const processedSec = us / 1_000_000;
            const ratio = Math.min(0.99, Math.max(0, processedSec / expectedDurationSec));
            const mapped = Math.round(progressStart + ratio * (progressEnd - progressStart));
            if (mapped !== job.progress) {
              job.progress = mapped;
              const elapsedTotalSec = (Date.now() - job.createdAt) / 1000;
              if (mapped >= 8) {
                const totalEstSec = elapsedTotalSec / (mapped / 100);
                job.etaSeconds = Math.max(1, Math.round(totalEstSec - elapsedTotalSec));
              }
              onProgress(job);
            }
          }
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-2000);
    });

    proc.on('error', (err) => {
      reject(err);
    });

    proc.on('close', (code) => {
      job.killProcess = undefined;
      if (job.cancelRequested) {
        reject(new Error('Processing was cancelled by user.'));
        return;
      }
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail.slice(-300)}`));
      }
    });
  });
}

export function startEnhancementJob(
  primaryVideo: StoredVideo,
  options: EnhancementOptions,
  onEvent: (job: StoredJob) => void
): StoredJob {
  const jobId = newId();
  const effectivePreview = options.previewOnly || options.processingMode === 'fast_preview';
  const effectiveTargetRes =
    effectivePreview && options.targetResolution === '4k'
      ? '1080p'
      : options.targetResolution;

  const dims = computeTargetDimensions(
    primaryVideo.width,
    primaryVideo.height,
    effectiveTargetRes,
    options.aspectRatio
  );

  const now = Date.now();
  const job: StoredJob = {
    jobId,
    videoId: primaryVideo.id,
    status: 'queued',
    progress: 2,
    etaSeconds: null,
    stageLabel: 'Initializing AI restoration pipeline',
    outputWidth: dims.width,
    outputHeight: dims.height,
    outputSizeBytes: null,
    outputUrl: null,
    downloadUrl: null,
    previewOnly: options.previewOnly,
    error: null,
    createdAt: now,
    completedAt: null,
    expiresAt: now + TEMP_TTL_MS,
    outputPath: null,
    scratchPaths: [],
    cancelRequested: false,
  };

  jobStore.set(jobId, job);

  // Run pipeline asynchronously in background
  void runEnhancementPipeline(job, primaryVideo, options, dims, onEvent);

  return job;
}

async function runEnhancementPipeline(
  job: StoredJob,
  primaryVideo: StoredVideo,
  options: EnhancementOptions,
  targetDims: { width: number; height: number },
  onEvent: (job: StoredJob) => void
): Promise<void> {
  const outPath = path.resolve(OUTPUTS_DIR, `${job.jobId}.mp4`);
  job.outputPath = outPath;

  try {
    // 1. Determine clip sequence (single or merged clips)
    const clipIds =
      options.mergeClipIds.length > 0 ? options.mergeClipIds : [primaryVideo.id];
    const clips: StoredVideo[] = [];
    for (const cid of clipIds) {
      const found = videoStore.get(cid);
      if (found && fs.existsSync(found.filePath)) {
        clips.push(found);
      }
    }
    if (clips.length === 0) {
      throw new Error('Source video is missing or expired.');
    }

    // Determine effective duration
    const trimStart = Math.max(0, options.trimStart || 0);
    const rawTrimEnd =
      options.trimEnd && options.trimEnd > trimStart
        ? Math.min(options.trimEnd, primaryVideo.durationSec)
        : primaryVideo.durationSec;

    let clipDuration = Math.max(0.5, rawTrimEnd - trimStart);
    if (options.previewOnly) {
      clipDuration = Math.min(4, clipDuration);
    }

    const speed = Math.min(2.0, Math.max(0.5, options.speed || 1));
    let workingInputPath = primaryVideo.filePath;
    let workingHasAudio = primaryVideo.hasAudio;
    let totalExpectedDuration = clipDuration / speed;

    // 2. If multiple clips are merged, first normalize & concatenate/xfade them into a unified base clip
    if (clips.length > 1 && !options.previewOnly) {
      job.status = 'processing';
      job.stageLabel = `Merging ${clips.length} clips with ${options.transition} transitions`;
      job.progress = 5;
      onEvent(job);

      const mergedPath = path.resolve(SCRATCH_DIR, `merged-${job.jobId}.mp4`);
      job.scratchPaths.push(mergedPath);

      const normW = Math.max(primaryVideo.width, 1280);
      const normH = Math.max(primaryVideo.height, 720);
      const evenW = Math.round(normW / 2) * 2;
      const evenH = Math.round(normH / 2) * 2;
      const allHaveAudio = clips.every((c) => c.hasAudio);

      const mergeArgs: string[] = ['-y'];
      for (const c of clips) {
        mergeArgs.push('-i', c.filePath);
      }

      const filterParts: string[] = [];
      let totalMergedDur = 0;

      for (let i = 0; i < clips.length; i++) {
        filterParts.push(
          `[${i}:v]scale=${evenW}:${evenH}:force_original_aspect_ratio=decrease,pad=${evenW}:${evenH}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${primaryVideo.fps},format=yuv420p[v${i}]`
        );
        if (allHaveAudio) {
          filterParts.push(
            `[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
          );
        }
        totalMergedDur += clips[i].durationSec;
      }

      if (options.transition === 'cut') {
        const concatInputs = clips
          .map((_, i) => (allHaveAudio ? `[v${i}][a${i}]` : `[v${i}]`))
          .join('');
        filterParts.push(
          `${concatInputs}concat=n=${clips.length}:v=1:a=${allHaveAudio ? 1 : 0}[vout]${
            allHaveAudio ? '[aout]' : ''
          }`
        );
      } else {
        const xfadeDur = 0.6;
        let prevV = 'v0';
        let offset = Math.max(0.5, clips[0].durationSec - xfadeDur);
        for (let i = 1; i < clips.length; i++) {
          const outV = i === clips.length - 1 ? 'vout' : `vx${i}`;
          filterParts.push(
            `[${prevV}][v${i}]xfade=transition=${options.transition}:duration=${xfadeDur}:offset=${offset.toFixed(
              2
            )}[${outV}]`
          );
          prevV = outV;
          offset += Math.max(0.5, clips[i].durationSec - xfadeDur);
        }
        if (allHaveAudio) {
          let prevA = 'a0';
          for (let i = 1; i < clips.length; i++) {
            const outA = i === clips.length - 1 ? 'aout' : `ax${i}`;
            filterParts.push(`[${prevA}][a${i}]acrossfade=d=${xfadeDur}[${outA}]`);
            prevA = outA;
          }
        }
      }

      mergeArgs.push('-filter_complex', filterParts.join(';'), '-map', '[vout]');
      if (allHaveAudio) {
        mergeArgs.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '160k');
      } else {
        mergeArgs.push('-an');
      }
      mergeArgs.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '18', mergedPath);

      const effectiveMergedDur =
        options.transition === 'cut'
          ? totalMergedDur
          : Math.max(1, totalMergedDur - (clips.length - 1) * 0.6);

      await spawnFfmpegWithProgress(
        mergeArgs,
        effectiveMergedDur,
        job,
        5,
        25,
        onEvent
      );
      workingInputPath = mergedPath;
      workingHasAudio = allHaveAudio;
      totalExpectedDuration = effectiveMergedDur / speed;
    }

    const isUltraFast =
      options.processingMode === 'ultra_fast' ||
      options.processingMode === 'fast_preview' ||
      options.previewOnly;

    // 3. Optional AI Stabilization Pass 1 (vidstabdetect in High Quality mode, single-pass deshake in Ultra Fast mode)
    let trfPath: string | null = null;
    const baseProgressStart = clips.length > 1 && !options.previewOnly ? 25 : 5;

    if (options.aiStabilize && !isUltraFast) {
      job.status = 'stabilizing_pass1';
      job.stageLabel = 'Pass 1/2: Analyzing camera motion vectors (VidStab)';
      job.progress = baseProgressStart;
      onEvent(job);

      trfPath = path.resolve(SCRATCH_DIR, `stab-${job.jobId}.trf`);
      job.scratchPaths.push(trfPath);

      const stabArgs: string[] = ['-y'];
      if (clips.length === 1 && trimStart > 0) {
        stabArgs.push('-ss', trimStart.toFixed(2));
      }
      if (clips.length === 1 && (options.previewOnly || options.trimEnd > 0)) {
        stabArgs.push('-t', clipDuration.toFixed(2));
      }
      stabArgs.push('-i', workingInputPath);
      stabArgs.push(
        '-vf',
        `vidstabdetect=shakiness=6:accuracy=12:result='${escapeFilterValue(trfPath)}'`,
        '-f',
        'null',
        '-'
      );

      await spawnFfmpegWithProgress(
        stabArgs,
        clipDuration,
        job,
        baseProgressStart,
        baseProgressStart + 25,
        onEvent
      );
    }

    // 4. Build Multi-Stage Restoration, Upscaling & Editor Filterchain
    job.status = 'processing';
    job.stageLabel = options.previewOnly || options.processingMode === 'fast_preview'
      ? 'Fast Preview: Rendering 4s Before/After comparison'
      : isUltraFast
      ? `Ultra Fast Enhance: Restoring & upscaling to ${targetDims.width}×${targetDims.height}`
      : `High Quality 4K: Restoring & upscaling to ${targetDims.width}×${targetDims.height}`;
    onEvent(job);

    const vFilters: string[] = [];

    // Stage A: Deblocking & AI Noise/Grain Reduction in native source resolution
    if (options.aiDenoise || options.oneClickAi) {
      const strength = Math.min(1, Math.max(0.1, options.denoiseStrength ?? 0.45));
      const lumaSpatial = (1.8 + strength * 3.0).toFixed(2);
      const chromaSpatial = (1.4 + strength * 2.4).toFixed(2);
      const temporal = (2.0 + strength * 3.2).toFixed(2);
      const isLowRes = Math.min(primaryVideo.width, primaryVideo.height) <= 480;
      if (!isUltraFast || isLowRes) {
        vFilters.push(`deblock=filter=${isLowRes ? 'strong' : 'weak'}:block=4`);
      }
      vFilters.push(`hqdn3d=${lumaSpatial}:${chromaSpatial}:${temporal}:${temporal}`);
    }

    // Stage B: Edge-Preserving Skin & Face Detail Restoration
    if (options.aiFaceRestore) {
      if (isUltraFast) {
        // Fast skin-preserving luminance/midtone clarity without expensive bilateral pass
        vFilters.push('colorbalance=rm=0.02:gm=0.01:bm=-0.01');
      } else if (Math.min(primaryVideo.width, primaryVideo.height) <= 1080) {
        vFilters.push('bilateral=sigmaS=1.5:sigmaR=0.04');
      }
    }

    // Stage C: Stabilization (single-pass deshake in Ultra Fast, 2-pass VidStab in High Quality)
    if (options.aiStabilize) {
      if (isUltraFast) {
        vFilters.push('deshake');
      } else if (trfPath && fs.existsSync(trfPath)) {
        vFilters.push(
          `vidstabtransform=input='${escapeFilterValue(trfPath)}':smoothing=14:optzoom=1:interpol=bicubic`
        );
      }
    }

    // Stage C2: AI Dynamic Color Correction & Cinematic Looks (applied in native space before upscaling for speed)
    let brightness = options.brightness ?? 0;
    let contrast = options.contrast ?? 1;
    let saturation = options.saturation ?? 1;

    if (options.aiColorCorrect) {
      if (Math.abs(brightness) < 0.005) brightness = 0.02;
      if (Math.abs(contrast - 1) < 0.01) contrast = 1.07;
      if (Math.abs(saturation - 1) < 0.01) saturation = 1.09;
    }

    if (
      Math.abs(brightness) > 0.005 ||
      Math.abs(contrast - 1) > 0.01 ||
      Math.abs(saturation - 1) > 0.01
    ) {
      vFilters.push(
        `eq=brightness=${brightness.toFixed(2)}:contrast=${contrast.toFixed(
          2
        )}:saturation=${saturation.toFixed(2)}`
      );
    }

    vFilters.push(...buildFilterLook(options.filterPreset));

    // Stage D: Aspect Ratio & Smart Framing + Upscaling (SIMD Bicubic in Ultra Fast, Lanczos in High Quality 4K)
    const isResized =
      targetDims.width !== primaryVideo.width ||
      targetDims.height !== primaryVideo.height ||
      options.aspectRatio !== 'original' ||
      options.aiUpscale;

    if (isResized) {
      const srcRatio = primaryVideo.width / Math.max(1, primaryVideo.height);
      const tgtRatio = targetDims.width / Math.max(1, targetDims.height);
      const makeEven = (n: number) => Math.max(2, Math.round(n / 2) * 2);

      const scaleFilter = (w: number, h: number) =>
        isUltraFast
          ? `scale=${w}:${h}:flags=bicubic`
          : `scale=${w}:${h}:flags=lanczos`;

      if (options.aspectRatio !== 'original' && options.fitMode === 'pad') {
        let fitW = targetDims.width;
        let fitH = targetDims.height;
        if (srcRatio > tgtRatio) {
          fitH = makeEven(targetDims.width / srcRatio);
        } else {
          fitW = makeEven(targetDims.height * srcRatio);
        }
        vFilters.push(scaleFilter(fitW, fitH));
        vFilters.push(
          `pad=${targetDims.width}:${targetDims.height}:(ow-iw)/2:(oh-ih)/2:color=0x080A10`
        );
      } else {
        let fillW = targetDims.width;
        let fillH = targetDims.height;
        if (options.aspectRatio !== 'original') {
          if (srcRatio > tgtRatio) {
            fillW = makeEven(targetDims.height * srcRatio);
          } else {
            fillH = makeEven(targetDims.width / srcRatio);
          }
        }
        vFilters.push(scaleFilter(fillW, fillH));
        if (fillW !== targetDims.width || fillH !== targetDims.height) {
          vFilters.push(`crop=${targetDims.width}:${targetDims.height}`);
        }
      }
      vFilters.push('setsar=1');
    }

    // Stage E: Contrast Adaptive Sharpening (CAS) + Detail Recovery
    const sharpAmount =
      options.sharpness > 0
        ? options.sharpness
        : options.aiUpscale || options.oneClickAi
        ? 0.55
        : 0;
    if (sharpAmount > 0.02) {
      const casStrength = Math.min(0.95, Math.max(0.1, sharpAmount)).toFixed(2);
      vFilters.push(`cas=strength=${casStrength}`);
      if (!isUltraFast && (options.aiBackgroundEnhance || options.aiFaceRestore)) {
        const unsharpLuma = (0.3 + sharpAmount * 0.55).toFixed(2);
        vFilters.push(`unsharp=lx=3:ly=3:la=${unsharpLuma}:cx=3:cy=3:ca=0.15`);
      }
    }

    // Stage F: Playback Speed / Slow Motion
    if (Math.abs(speed - 1) >= 0.01) {
      vFilters.push(`setpts=${(1 / speed).toFixed(3)}*PTS`);
    }

    // Stage I: Burned-In Subtitles (.srt)
    if (options.subtitlesSrt && options.subtitlesSrt.trim().length > 0) {
      const srtPath = path.resolve(SCRATCH_DIR, `subs-${job.jobId}.srt`);
      fs.writeFileSync(srtPath, options.subtitlesSrt.trim() + '\n', 'utf8');
      job.scratchPaths.push(srtPath);
      vFilters.push(
        `subtitles='${escapeFilterValue(
          srtPath
        )}':force_style='FontName=DejaVu Sans,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00080A10,BorderStyle=1,Outline=2,Shadow=1,MarginV=28'`
      );
    }

    // Stage J: Burned-In Title / Text Overlay (via textfile to eliminate injection/escaping pitfalls)
    if (options.overlayText && options.overlayText.trim().length > 0) {
      const txtPath = path.resolve(SCRATCH_DIR, `text-${job.jobId}.txt`);
      fs.writeFileSync(txtPath, options.overlayText.trim(), 'utf8');
      job.scratchPaths.push(txtPath);

      const yExpr =
        options.textPosition === 'top'
          ? 'h*0.08'
          : options.textPosition === 'center'
          ? '(h-text_h)/2'
          : 'h-text_h-h*0.09';

      const fontSize = Math.max(24, Math.round(targetDims.height * 0.042));
      vFilters.push(
        `drawtext=fontfile='${FONT_PATH}':textfile='${escapeFilterValue(
          txtPath
        )}':reload=0:fontsize=${fontSize}:fontcolor=white:borderw=3:bordercolor=black@0.72:x=(w-text_w)/2:y=${yExpr}`
      );
    }

    vFilters.push('format=yuv420p');

    // 5. Assemble FFmpeg Input & Audio Graph
    const renderArgs: string[] = ['-y'];
    if (clips.length === 1 && trimStart > 0) {
      renderArgs.push('-ss', trimStart.toFixed(2));
    }
    if (clips.length === 1 && (options.previewOnly || options.trimEnd > 0)) {
      renderArgs.push('-t', clipDuration.toFixed(2));
    }
    renderArgs.push('-i', workingInputPath);

    let musicInputPath: string | null = null;
    if (options.audioMode === 'mix_music' && options.musicTrackId !== 'none') {
      if (options.musicTrackId === 'uploaded' && options.uploadedAudioId) {
        const storedAudio = audioStore.get(options.uploadedAudioId);
        if (storedAudio && fs.existsSync(storedAudio.filePath)) {
          musicInputPath = storedAudio.filePath;
        }
      } else if (options.musicTrackId !== 'uploaded') {
        const genAudioPath = path.resolve(SCRATCH_DIR, `music-${job.jobId}.wav`);
        job.scratchPaths.push(genAudioPath);
        await generateBuiltinMusicTrack(
          options.musicTrackId,
          totalExpectedDuration,
          genAudioPath
        );
        musicInputPath = genAudioPath;
      }
    }

    if (musicInputPath) {
      renderArgs.push('-stream_loop', '-1', '-i', musicInputPath);
    }

    const atempo = buildAtempoChain(speed);
    const filterComplexParts: string[] = [`[0:v]${vFilters.join(',')}[vout]`];

    let audioMapArg: string[] = [];
    if (options.audioMode === 'mute') {
      audioMapArg = ['-an'];
    } else if (musicInputPath) {
      const mVol = Math.min(1, Math.max(0.1, options.musicVolume ?? 0.45)).toFixed(2);
      if (workingHasAudio) {
        const srcAFilter = atempo ? `${atempo},volume=0.85` : 'volume=0.85';
        filterComplexParts.push(`[0:a]${srcAFilter}[a_orig]`);
        filterComplexParts.push(`[1:a]volume=${mVol}[a_bgm]`);
        filterComplexParts.push(
          `[a_orig][a_bgm]amix=inputs=2:duration=first:dropout_transition=2[aout]`
        );
      } else {
        filterComplexParts.push(
          `[1:a]volume=${mVol},atrim=0:${totalExpectedDuration.toFixed(2)}[aout]`
        );
      }
      audioMapArg = ['-map', '[aout]', '-c:a', 'aac', '-b:a', '192k'];
    } else if (workingHasAudio) {
      if (atempo) {
        filterComplexParts.push(`[0:a]${atempo}[aout]`);
        audioMapArg = ['-map', '[aout]', '-c:a', 'aac', '-b:a', '192k'];
      } else {
        const srcExt = path.extname(workingInputPath).toLowerCase();
        const mp4AudioSafe = srcExt === '.mp4' || srcExt === '.mov' || srcExt === '.m4v';
        audioMapArg = mp4AudioSafe
          ? ['-map', '0:a?', '-c:a', 'copy']
          : ['-map', '0:a?', '-c:a', 'aac', '-b:a', '160k'];
      }
    } else {
      audioMapArg = ['-an'];
    }

    const hwEncoder = detectVideoEncoder();
    const encodePreset = isUltraFast
      ? 'ultrafast'
      : targetDims.width >= 3800
      ? 'veryfast'
      : targetDims.width >= 2500
      ? 'faster'
      : 'fast';

    const encoderArgs =
      hwEncoder === 'h264_nvenc'
        ? ['-c:v', 'h264_nvenc', '-preset', isUltraFast ? 'p1' : 'p4', '-cq', '20']
        : [
            '-c:v',
            'libx264',
            '-preset',
            encodePreset,
            ...(isUltraFast ? [] : ['-tune', 'film']),
            '-crf',
            isUltraFast ? '22' : '19',
          ];

    renderArgs.push(
      '-filter_complex',
      filterComplexParts.join(';'),
      '-filter_complex_threads',
      '0',
      '-map',
      '[vout]',
      ...audioMapArg,
      ...encoderArgs,
      '-threads',
      '0',
      '-movflags',
      '+faststart',
      outPath
    );

    const renderStartProgress =
      options.aiStabilize && !isUltraFast ? baseProgressStart + 25 : baseProgressStart;

    await spawnFfmpegWithProgress(
      renderArgs,
      totalExpectedDuration,
      job,
      renderStartProgress,
      98,
      onEvent
    );

    const outStat = fs.statSync(outPath);
    job.status = 'completed';
    job.progress = 100;
    job.etaSeconds = 0;
    job.stageLabel = options.previewOnly || options.processingMode === 'fast_preview'
      ? 'Fast preview ready for Before/After comparison'
      : isUltraFast
      ? 'Ultra Fast AI enhancement complete'
      : 'High Quality 4K enhancement complete';
    job.outputSizeBytes = outStat.size;
    job.outputUrl = `/api/jobs/${job.jobId}/stream`;
    job.downloadUrl = `/api/jobs/${job.jobId}/download`;
    job.completedAt = Date.now();
    job.expiresAt = Date.now() + TEMP_TTL_MS;
    onEvent(job);
  } catch (err) {
    safeUnlink(outPath);
    job.outputPath = null;
    if (job.cancelRequested) {
      job.status = 'cancelled';
      job.stageLabel = 'Cancelled';
      job.error = 'Processing cancelled.';
    } else {
      job.status = 'failed';
      job.stageLabel = 'Failed';
      job.error = err instanceof Error ? err.message : 'Video processing failed.';
    }
    job.etaSeconds = null;
    onEvent(job);
  } finally {
    for (const p of job.scratchPaths) {
      safeUnlink(p);
    }
    job.scratchPaths = [];
  }
}

export function serializeVideoMetadata(v: StoredVideo): VideoMetadata {
  return {
    id: v.id,
    originalName: v.originalName,
    sizeBytes: v.sizeBytes,
    durationSec: v.durationSec,
    width: v.width,
    height: v.height,
    fps: v.fps,
    codec: v.codec,
    bitrateKbps: v.bitrateKbps,
    hasAudio: v.hasAudio,
    qualityTier: v.qualityTier,
    previewUrl: v.previewUrl,
    uploadConfirmed: v.uploadConfirmed ?? true,
    createdAt: v.createdAt,
    expiresAt: v.expiresAt,
  };
}
