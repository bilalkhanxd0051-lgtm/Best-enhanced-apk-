import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type {
  EnhancementOptions,
  LimitsInfo,
  ProcessingJob,
  ProcessingMode,
} from './src/types/studio.ts';
import { analyzeVideoWithAi, generateSubtitlesWithAi } from './server/aiAnalyzer.ts';
import {
  createSampleVideo,
  registerUploadedVideo,
  serializeVideoMetadata,
  startEnhancementJob,
} from './server/processor.ts';
import {
  AUDIO_DIR,
  audioStore,
  cleanupExpiredResources,
  ensureWorkspaceDirs,
  isValidId,
  jobStore,
  MAX_DURATION_SEC,
  MAX_UPLOAD_BYTES,
  newId,
  safeResolveInDir,
  safeUnlink,
  sweepWorkspaceOnStartup,
  TEMP_TTL_MS,
  UPLOADS_DIR,
  uploadSessionStore,
  videoStore,
  type StoredJob,
} from './server/storage.ts';

sweepWorkspaceOnStartup();
setInterval(cleanupExpiredResources, 60_000);

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v', '.3gp']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg']);

const videoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureWorkspaceDirs();
      cb(null, UPLOADS_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = VIDEO_EXTS.has(ext) ? ext : '.mp4';
      cb(null, `${newId()}${safeExt}`);
    },
  }),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mimeOk = file.mimetype.startsWith('video/');
    if (mimeOk || VIDEO_EXTS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported video format. Please upload MP4, MOV, WebM, MKV, or AVI.'));
    }
  },
});

const audioUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureWorkspaceDirs();
      cb(null, AUDIO_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = AUDIO_EXTS.has(ext) ? ext : '.mp3';
      cb(null, `${newId()}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 30 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mimeOk = file.mimetype.startsWith('audio/');
    if (mimeOk || AUDIO_EXTS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported audio format. Please upload MP3, WAV, M4A, AAC, or OGG.'));
    }
  },
});

function serializeJob(job: StoredJob): ProcessingJob {
  return {
    jobId: job.jobId,
    videoId: job.videoId,
    status: job.status,
    progress: job.progress,
    etaSeconds: job.etaSeconds,
    stageLabel: job.stageLabel,
    outputWidth: job.outputWidth,
    outputHeight: job.outputHeight,
    outputSizeBytes: job.outputSizeBytes,
    outputUrl: job.outputUrl,
    downloadUrl: job.downloadUrl,
    previewOnly: job.previewOnly,
    error: job.error,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
    expiresAt: job.expiresAt,
  };
}

// SSE subscriber registry per jobId
const jobSubscribers = new Map<string, Set<Response>>();

function broadcastJobUpdate(job: StoredJob): void {
  const subs = jobSubscribers.get(job.jobId);
  if (!subs || subs.size === 0) return;
  const payload = `data: ${JSON.stringify(serializeJob(job))}\n\n`;
  for (const res of subs) {
    res.write(payload);
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      res.end();
    }
  }
  if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
    jobSubscribers.delete(job.jobId);
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/limits', (_req: Request, res: Response) => {
    const info: LimitsInfo = {
      maxFileSizeMb: Math.round(MAX_UPLOAD_BYTES / (1024 * 1024)),
      maxDurationSec: MAX_DURATION_SEC,
      tempRetentionMinutes: Math.round(TEMP_TTL_MS / 60000),
      watermark: false,
      freeTier: true,
    };
    res.json(info);
  });

  app.post('/api/videos/upload/init', (req: Request, res: Response) => {
    const { fileName, fileSize, mimeType } = (req.body || {}) as {
      fileName?: string;
      fileSize?: number;
      mimeType?: string;
    };

    const safeName = path.basename(String(fileName || 'video.mp4'));
    const ext = path.extname(safeName).toLowerCase();
    const safeExt = VIDEO_EXTS.has(ext) ? ext : '.mp4';
    const isVideoMime = typeof mimeType === 'string' && mimeType.startsWith('video/');

    if (!isVideoMime && !VIDEO_EXTS.has(ext)) {
      res.status(400).json({
        error: 'Unsupported video format. Please upload MP4, MOV, WebM, MKV, AVI, or 3GP.',
      });
      return;
    }

    const expectedSize = Number(fileSize || 0);
    if (!Number.isFinite(expectedSize) || expectedSize <= 0) {
      res.status(400).json({ error: 'Selected video file appears empty (0 bytes).' });
      return;
    }
    if (expectedSize > MAX_UPLOAD_BYTES) {
      res.status(413).json({
        error: `File exceeds the ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB limit.`,
      });
      return;
    }

    ensureWorkspaceDirs();
    const uploadId = newId();
    const filePath = safeResolveInDir(UPLOADS_DIR, `${uploadId}${safeExt}`);
    fs.writeFileSync(filePath, Buffer.alloc(0), { mode: 0o644 });

    const now = Date.now();
    uploadSessionStore.set(uploadId, {
      uploadId,
      filePath,
      originalName: safeName,
      expectedSize,
      receivedBytes: 0,
      createdAt: now,
      expiresAt: now + TEMP_TTL_MS,
    });

    res.status(201).json({
      uploadId,
      chunkSizeBytes: 2 * 1024 * 1024,
    });
  });

  app.post(
    '/api/videos/upload/chunk',
    express.raw({ type: 'application/octet-stream', limit: '4mb' }),
    (req: Request, res: Response) => {
      req.setTimeout(0);
      const uploadId = String(req.headers['x-upload-id'] || req.query.uploadId || '');
      const offset = Number(req.headers['x-chunk-offset'] ?? req.query.offset ?? -1);

      if (!isValidId(uploadId)) {
        res.status(400).json({ error: 'Invalid upload session ID.' });
        return;
      }

      const session = uploadSessionStore.get(uploadId);
      if (!session || !fs.existsSync(session.filePath)) {
        res.status(404).json({ error: 'Upload session expired or missing. Please try again.' });
        return;
      }

      const chunk = req.body as Buffer;
      if (!Buffer.isBuffer(chunk) || chunk.length === 0) {
        res.status(400).json({ error: 'Empty upload chunk received.' });
        return;
      }

      if (!Number.isFinite(offset) || offset < 0 || offset + chunk.length > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'Invalid chunk byte offset or size limit exceeded.' });
        return;
      }

      const fd = fs.openSync(session.filePath, 'r+');
      try {
        fs.writeSync(fd, chunk, 0, chunk.length, offset);
      } finally {
        fs.closeSync(fd);
      }

      session.receivedBytes = Math.max(session.receivedBytes, offset + chunk.length);
      res.status(200).json({
        ok: true,
        receivedBytes: session.receivedBytes,
      });
    }
  );

  app.post('/api/videos/upload/complete', async (req: Request, res: Response) => {
    const { uploadId } = (req.body || {}) as { uploadId?: string };
    if (!uploadId || !isValidId(uploadId)) {
      res.status(400).json({ error: 'Invalid upload session ID.' });
      return;
    }

    const session = uploadSessionStore.get(uploadId);
    if (!session) {
      res.status(404).json({ error: 'Upload session not found or expired.' });
      return;
    }
    uploadSessionStore.delete(uploadId);

    try {
      if (!fs.existsSync(session.filePath)) {
        throw new Error('Uploaded file missing on server storage.');
      }
      const stat = fs.statSync(session.filePath);
      if (stat.size <= 0) {
        safeUnlink(session.filePath);
        throw new Error('Uploaded file arrived empty (0 bytes).');
      }

      const stored = await registerUploadedVideo(session.filePath, session.originalName);
      res.status(201).json(serializeVideoMetadata(stored));
    } catch (err) {
      safeUnlink(session.filePath);
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not verify uploaded video.',
      });
    }
  });

  app.post('/api/videos/upload', (req: Request, res: Response) => {
    req.setTimeout(0);
    videoUpload.single('video')(req, res, async (err) => {
      if (err) {
        const msg =
          err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
            ? `Video exceeds the ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.`
            : err instanceof Error
            ? err.message
            : 'Upload failed.';
        res.status(400).json({ error: msg });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No video file provided.' });
        return;
      }
      try {
        const stored = await registerUploadedVideo(
          req.file.path,
          path.basename(req.file.originalname || 'video.mp4')
        );
        res.status(201).json(serializeVideoMetadata(stored));
      } catch (probeErr) {
        safeUnlink(req.file.path);
        res.status(400).json({
          error:
            probeErr instanceof Error ? probeErr.message : 'Could not inspect video file.',
        });
      }
    });
  });

  app.post('/api/videos/sample', async (req: Request, res: Response) => {
    try {
      const variant = req.body?.variant === 'portrait' ? 'portrait' : 'street';
      const stored = await createSampleVideo(variant);
      res.json(serializeVideoMetadata(stored));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create sample clip.',
      });
    }
  });

  app.post('/api/audio/upload', (req: Request, res: Response) => {
    audioUpload.single('audio')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Audio upload failed.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No audio file provided.' });
        return;
      }
      const id = newId();
      const now = Date.now();
      audioStore.set(id, {
        id,
        originalName: path.basename(req.file.originalname || 'track.mp3'),
        filePath: req.file.path,
        createdAt: now,
        expiresAt: now + TEMP_TTL_MS,
      });
      res.json({ id, originalName: path.basename(req.file.originalname || 'track.mp3') });
    });
  });

  app.get('/api/videos/:id/stream', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!isValidId(id)) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    const video = videoStore.get(id);
    if (!video || !fs.existsSync(video.filePath)) {
      res.status(404).json({ error: 'Video not found or expired.' });
      return;
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.sendFile(safeResolveInDir(UPLOADS_DIR, path.basename(video.filePath)));
  });

  app.delete('/api/videos/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!isValidId(id)) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    const video = videoStore.get(id);
    if (video) {
      safeUnlink(video.filePath);
      videoStore.delete(id);
    }
    res.json({ deleted: true });
  });

  app.post('/api/videos/:id/analyze', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!isValidId(id)) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    const video = videoStore.get(id);
    if (!video || !fs.existsSync(video.filePath)) {
      res.status(404).json({ error: 'Video not found or expired.' });
      return;
    }

    try {
      const analysis = await analyzeVideoWithAi(video);
      res.json(analysis);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI analysis failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/videos/:id/transcribe', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!isValidId(id)) {
      res.status(400).json({ error: 'Invalid video ID.' });
      return;
    }
    const video = videoStore.get(id);
    if (!video || !fs.existsSync(video.filePath)) {
      res.status(404).json({ error: 'Video not found or expired.' });
      return;
    }

    try {
      const srt = await generateSubtitlesWithAi(video);
      res.json({ srt });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Audio transcription failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/jobs', (req: Request, res: Response) => {
    const { videoId, options } = req.body as {
      videoId?: string;
      options?: EnhancementOptions;
    };

    if (!videoId || !isValidId(videoId)) {
      res.status(400).json({ error: 'Invalid primary video ID.' });
      return;
    }
    const video = videoStore.get(videoId);
    if (!video || !fs.existsSync(video.filePath)) {
      res.status(404).json({ error: 'Video not found or expired. Please upload again.' });
      return;
    }

    const validMode = (m: unknown): ProcessingMode =>
      m === 'ultra_fast' || m === 'fast_preview' || m === 'high_quality_4k'
        ? m
        : 'ultra_fast';

    const sanitizedOptions: EnhancementOptions = {
      processingMode: validMode(options?.processingMode),
      oneClickAi: Boolean(options?.oneClickAi ?? true),
      aiUpscale: Boolean(options?.aiUpscale ?? true),
      aiDenoise: Boolean(options?.aiDenoise ?? true),
      aiFaceRestore: Boolean(options?.aiFaceRestore ?? false),
      aiColorCorrect: Boolean(options?.aiColorCorrect ?? true),
      aiBackgroundEnhance: Boolean(options?.aiBackgroundEnhance ?? true),
      aiStabilize: Boolean(options?.aiStabilize ?? false),
      targetResolution: options?.targetResolution ?? '4k',
      aspectRatio: options?.aspectRatio ?? 'original',
      fitMode: options?.fitMode === 'pad' ? 'pad' : 'crop',
      previewOnly:
        Boolean(options?.previewOnly ?? false) ||
        options?.processingMode === 'fast_preview',
      trimStart: Math.max(0, Number(options?.trimStart ?? 0) || 0),
      trimEnd: Math.max(0, Number(options?.trimEnd ?? 0) || 0),
      speed: Number(options?.speed ?? 1) || 1,
      brightness: Number(options?.brightness ?? 0) || 0,
      contrast: Number(options?.contrast ?? 1) || 1,
      saturation: Number(options?.saturation ?? 1) || 1,
      sharpness: Number(options?.sharpness ?? 0.55) || 0,
      denoiseStrength: Number(options?.denoiseStrength ?? 0.45) || 0,
      filterPreset: options?.filterPreset ?? 'none',
      audioMode: options?.audioMode ?? 'keep',
      musicTrackId: options?.musicTrackId ?? 'none',
      uploadedAudioId:
        options?.uploadedAudioId && isValidId(options.uploadedAudioId)
          ? options.uploadedAudioId
          : undefined,
      musicVolume: Number(options?.musicVolume ?? 0.45) || 0.45,
      overlayText: typeof options?.overlayText === 'string' ? options.overlayText.slice(0, 140) : '',
      textPosition: options?.textPosition ?? 'bottom',
      subtitlesSrt:
        typeof options?.subtitlesSrt === 'string' ? options.subtitlesSrt.slice(0, 20000) : '',
      mergeClipIds: Array.isArray(options?.mergeClipIds)
        ? options.mergeClipIds.filter((id) => typeof id === 'string' && isValidId(id))
        : [videoId],
      transition: options?.transition ?? 'fade',
    };

    const job = startEnhancementJob(video, sanitizedOptions, broadcastJobUpdate);
    res.json(serializeJob(job));
  });

  app.get('/api/jobs/:jobId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    if (!isValidId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const job = jobStore.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found or expired.' });
      return;
    }
    res.json(serializeJob(job));
  });

  app.get('/api/jobs/:jobId/events', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    if (!isValidId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const job = jobStore.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify(serializeJob(job))}\n\n`);

    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      res.end();
      return;
    }

    let set = jobSubscribers.get(jobId);
    if (!set) {
      set = new Set();
      jobSubscribers.set(jobId, set);
    }
    set.add(res);

    req.on('close', () => {
      set?.delete(res);
      if (set && set.size === 0) {
        jobSubscribers.delete(jobId);
      }
    });
  });

  app.delete('/api/jobs/:jobId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    if (!isValidId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const job = jobStore.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    job.cancelRequested = true;
    job.killProcess?.();
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      safeUnlink(job.outputPath);
      jobStore.delete(jobId);
    }
    res.json({ cancelled: true });
  });

  app.get('/api/jobs/:jobId/stream', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    if (!isValidId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const job = jobStore.get(jobId);
    if (!job || !job.outputPath || !fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: 'Enhanced output not found or expired.' });
      return;
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.type('video/mp4');
    res.sendFile(job.outputPath);
  });

  app.get('/api/jobs/:jobId/download', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    if (!isValidId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const job = jobStore.get(jobId);
    if (!job || !job.outputPath || !fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: 'Enhanced output not found or expired.' });
      return;
    }
    const srcVideo = videoStore.get(job.videoId);
    const baseName = srcVideo
      ? path.basename(srcVideo.originalName, path.extname(srcVideo.originalName))
      : 'video';
    const cleanBase = baseName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'video';
    const resLabel = job.outputWidth >= 3800 ? '4K' : job.outputWidth >= 2500 ? '2K' : `${job.outputHeight}p`;
    res.type('video/mp4');
    res.download(job.outputPath, `KAPTAAN_${resLabel}_${cleanBase}.mp4`);
  });

  // Guarantee /api/* always returns structured JSON errors instead of Express HTML error pages
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const msg = err instanceof Error ? err.message : 'Unexpected server error.';
    if (!res.headersSent) {
      res.status(500).json({ error: msg });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`KAPTAAN AI VIDEO ENHANCER server running on http://0.0.0.0:${port}`);
  });
  server.requestTimeout = 0;
}

void startServer();
