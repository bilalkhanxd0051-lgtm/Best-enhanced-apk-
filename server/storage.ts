import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ProcessingJob, VideoMetadata } from '../src/types/studio.ts';

export const WORKSPACE_DIR = path.resolve(os.tmpdir(), 'kaptaan-video-studio');
export const UPLOADS_DIR = path.resolve(WORKSPACE_DIR, 'uploads');
export const OUTPUTS_DIR = path.resolve(WORKSPACE_DIR, 'outputs');
export const AUDIO_DIR = path.resolve(WORKSPACE_DIR, 'audio');
export const SCRATCH_DIR = path.resolve(WORKSPACE_DIR, 'scratch');

export const MAX_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB
export const MAX_DURATION_SEC = 180; // 3 minutes
export const TEMP_TTL_MS = 25 * 60 * 1000; // 25 minutes automatic temp deletion

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StoredVideo extends VideoMetadata {
  filePath: string;
}

export interface StoredAudio {
  id: string;
  originalName: string;
  filePath: string;
  createdAt: number;
  expiresAt: number;
}

export interface StoredJob extends ProcessingJob {
  outputPath: string | null;
  scratchPaths: string[];
  cancelRequested: boolean;
  killProcess?: () => void;
}

export interface UploadSession {
  uploadId: string;
  filePath: string;
  originalName: string;
  expectedSize: number;
  receivedBytes: number;
  createdAt: number;
  expiresAt: number;
}

export const videoStore = new Map<string, StoredVideo>();
export const audioStore = new Map<string, StoredAudio>();
export const jobStore = new Map<string, StoredJob>();
export const uploadSessionStore = new Map<string, UploadSession>();

export function ensureWorkspaceDirs(): void {
  for (const dir of [WORKSPACE_DIR, UPLOADS_DIR, OUTPUTS_DIR, AUDIO_DIR, SCRATCH_DIR]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  }
}

export function isValidId(id: string): boolean {
  return UUID_REGEX.test(id);
}

export function newId(): string {
  return crypto.randomUUID();
}

export function safeResolveInDir(baseDir: string, fileName: string): string {
  const sanitized = path.basename(fileName);
  const resolved = path.resolve(baseDir, sanitized);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path');
  }
  return resolved;
}

export function safeUnlink(targetPath: string | null | undefined): void {
  if (!targetPath) return;
  try {
    const resolved = path.resolve(targetPath);
    if (!resolved.startsWith(WORKSPACE_DIR + path.sep)) return;
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // Ignore cleanup errors on already-removed temp files
  }
}

export function cleanupExpiredResources(): void {
  const now = Date.now();

  for (const [id, job] of jobStore.entries()) {
    if (job.status === 'processing' || job.status === 'stabilizing_pass1' || job.status === 'queued') {
      continue;
    }
    if (now > job.expiresAt) {
      safeUnlink(job.outputPath);
      for (const p of job.scratchPaths) safeUnlink(p);
      jobStore.delete(id);
    }
  }

  for (const [id, video] of videoStore.entries()) {
    const hasActiveJob = Array.from(jobStore.values()).some(
      (j) =>
        j.videoId === id &&
        (j.status === 'queued' || j.status === 'processing' || j.status === 'stabilizing_pass1')
    );
    if (!hasActiveJob && now > video.expiresAt) {
      safeUnlink(video.filePath);
      videoStore.delete(id);
    }
  }

  for (const [id, audio] of audioStore.entries()) {
    if (now > audio.expiresAt) {
      safeUnlink(audio.filePath);
      audioStore.delete(id);
    }
  }

  // Sweep orphaned files older than 40 minutes
  for (const dir of [UPLOADS_DIR, OUTPUTS_DIR, AUDIO_DIR, SCRATCH_DIR]) {
    try {
      const entries = fs.readdirSync(dir);
      for (const name of entries) {
        const full = path.resolve(dir, name);
        if (!full.startsWith(dir + path.sep)) continue;
        const stat = fs.statSync(full);
        if (stat.isFile() && now - stat.mtimeMs > 40 * 60 * 1000) {
          fs.unlinkSync(full);
        }
      }
    } catch {
      // Ignore directory sweep errors
    }
  }
}

export function sweepWorkspaceOnStartup(): void {
  ensureWorkspaceDirs();
  const now = Date.now();
  for (const dir of [UPLOADS_DIR, OUTPUTS_DIR, AUDIO_DIR, SCRATCH_DIR]) {
    try {
      const entries = fs.readdirSync(dir);
      for (const name of entries) {
        const full = path.resolve(dir, name);
        if (!full.startsWith(dir + path.sep)) continue;
        const stat = fs.statSync(full);
        if (stat.isFile() && now - stat.mtimeMs > 5 * 60 * 1000) {
          fs.unlinkSync(full);
        }
      }
    } catch {
      // Ignore startup sweep errors
    }
  }
}
