import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AiAnalysisResult } from '../src/types/studio.ts';
import { newId, safeUnlink, SCRATCH_DIR, type StoredVideo } from './storage.ts';

const execFileAsync = promisify(execFile);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function extractKeyframes(video: StoredVideo): Promise<string[]> {
  const duration = Math.max(1, video.durationSec || 4);
  const timestamps = [
    Math.max(0.1, duration * 0.15),
    Math.max(0.2, duration * 0.5),
    Math.max(0.3, duration * 0.85),
  ];

  const framePaths: string[] = [];
  for (const ts of timestamps) {
    const outPath = path.resolve(SCRATCH_DIR, `frame-${newId()}.jpg`);
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-ss',
          ts.toFixed(2),
          '-i',
          video.filePath,
          '-frames:v',
          '1',
          '-vf',
          'scale=min(960\\,iw):-2',
          '-q:v',
          '3',
          outPath,
        ],
        { timeout: 15000 }
      );
      if (fs.existsSync(outPath)) {
        framePaths.push(outPath);
      }
    } catch {
      safeUnlink(outPath);
    }
  }

  if (framePaths.length === 0) {
    const fallbackPath = path.resolve(SCRATCH_DIR, `frame-${newId()}.jpg`);
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', video.filePath, '-frames:v', '1', '-q:v', '3', fallbackPath],
      { timeout: 15000 }
    );
    if (fs.existsSync(fallbackPath)) {
      framePaths.push(fallbackPath);
    }
  }

  return framePaths;
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
      if (!isTransient || attempt === maxAttempts) {
        break;
      }
      await new Promise((r) => setTimeout(r, attempt * 900));
    }
  }
  const raw = lastErr instanceof Error ? lastErr.message : String(lastErr);
  if (raw.includes('503') || raw.includes('UNAVAILABLE')) {
    throw new Error('AI inspection model is temporarily busy. Please retry in a few seconds—you can still click Enhance to 4K immediately.');
  }
  throw lastErr instanceof Error ? lastErr : new Error(raw);
}

export async function analyzeVideoWithAi(video: StoredVideo): Promise<AiAnalysisResult> {
  const ai = getGeminiClient();
  const framePaths = await extractKeyframes(video);

  try {
    if (framePaths.length === 0) {
      throw new Error('Could not extract frames from the uploaded video for AI inspection.');
    }

    const parts: Array<
      | { inlineData: { mimeType: string; data: string } }
      | { text: string }
    > = framePaths.map((fp) => ({
      inlineData: {
        mimeType: 'image/jpeg',
        data: fs.readFileSync(fp).toString('base64'),
      },
    }));

    parts.push({
      text: `You are a senior video restoration and color-grading engineer inspecting ${framePaths.length} representative frames from a ${video.width}x${video.height} (${video.qualityTier}, ${video.fps} fps, ${video.durationSec.toFixed(1)}s, ${video.codec}, ${video.bitrateKbps} kbps) video.
Evaluate compression artifacts, grain/noise, skin/face presence, sharpness/blur, lighting exposure, and color balance.
Return calibrated FFmpeg restoration parameters:
- brightness: between -0.15 and 0.15 (0 is neutral)
- contrast: between 0.90 and 1.25 (1.0 is neutral)
- saturation: between 0.90 and 1.30 (1.0 is neutral)
- sharpness: between 0.20 and 0.85
- denoiseStrength: between 0.15 and 0.85
- filterPreset: one of "none", "cinema_warm", "crisp_daylight", "midnight_blue", "vivid_pop", "film_matte"
- recommendedTarget: "1080p", "2k", or "4k"
- autoEditNote: concise 1-sentence recommendation for trim/pacing/stabilization or framing.`,
    });

    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sceneSummary: { type: Type.STRING },
              lightingAssessment: { type: Type.STRING },
              detectedFaces: { type: Type.BOOLEAN },
              noiseLevel: { type: Type.STRING },
              blurLevel: { type: Type.STRING },
              compressionArtifacts: { type: Type.STRING },
              recommendedTarget: { type: Type.STRING },
              autoEditNote: { type: Type.STRING },
              suggestedTitle: { type: Type.STRING },
              suggestedSettings: {
                type: Type.OBJECT,
                properties: {
                  aiDenoise: { type: Type.BOOLEAN },
                  aiFaceRestore: { type: Type.BOOLEAN },
                  aiColorCorrect: { type: Type.BOOLEAN },
                  aiBackgroundEnhance: { type: Type.BOOLEAN },
                  aiStabilize: { type: Type.BOOLEAN },
                  brightness: { type: Type.NUMBER },
                  contrast: { type: Type.NUMBER },
                  saturation: { type: Type.NUMBER },
                  sharpness: { type: Type.NUMBER },
                  denoiseStrength: { type: Type.NUMBER },
                  filterPreset: { type: Type.STRING },
                },
              },
            },
          },
        },
      })
    );

    const rawText = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawText) as Partial<AiAnalysisResult>;

    const clamp = (val: unknown, min: number, max: number, fallback: number): number => {
      const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
      return Math.min(max, Math.max(min, Number(n.toFixed(2))));
    };

    const validPreset = (
      val: unknown
    ): AiAnalysisResult['suggestedSettings']['filterPreset'] => {
      const allowed = [
        'none',
        'cinema_warm',
        'crisp_daylight',
        'midnight_blue',
        'vivid_pop',
        'film_matte',
      ] as const;
      return allowed.includes(val as (typeof allowed)[number])
        ? (val as AiAnalysisResult['suggestedSettings']['filterPreset'])
        : 'none';
    };

    return {
      sceneSummary: parsed.sceneSummary || 'Video clip inspected for restoration.',
      lightingAssessment: parsed.lightingAssessment || 'Balanced exposure profile.',
      detectedFaces: Boolean(parsed.detectedFaces),
      noiseLevel:
        parsed.noiseLevel === 'high' || parsed.noiseLevel === 'moderate'
          ? parsed.noiseLevel
          : 'low',
      blurLevel:
        parsed.blurLevel === 'motion_blurred' || parsed.blurLevel === 'soft'
          ? parsed.blurLevel
          : 'sharp',
      compressionArtifacts:
        parsed.compressionArtifacts === 'severe' || parsed.compressionArtifacts === 'moderate'
          ? parsed.compressionArtifacts
          : 'none',
      recommendedTarget:
        parsed.recommendedTarget === '1080p' || parsed.recommendedTarget === '2k'
          ? parsed.recommendedTarget
          : '4k',
      autoEditNote:
        parsed.autoEditNote || 'Enable 4K Super-Sampling with Contrast Adaptive Sharpening.',
      suggestedTitle: parsed.suggestedTitle || '',
      suggestedSettings: {
        aiDenoise: parsed.suggestedSettings?.aiDenoise ?? true,
        aiFaceRestore:
          parsed.suggestedSettings?.aiFaceRestore ?? Boolean(parsed.detectedFaces),
        aiColorCorrect: parsed.suggestedSettings?.aiColorCorrect ?? true,
        aiBackgroundEnhance: parsed.suggestedSettings?.aiBackgroundEnhance ?? true,
        aiStabilize: parsed.suggestedSettings?.aiStabilize ?? false,
        brightness: clamp(parsed.suggestedSettings?.brightness, -0.15, 0.15, 0.02),
        contrast: clamp(parsed.suggestedSettings?.contrast, 0.9, 1.25, 1.08),
        saturation: clamp(parsed.suggestedSettings?.saturation, 0.9, 1.3, 1.08),
        sharpness: clamp(parsed.suggestedSettings?.sharpness, 0.2, 0.85, 0.55),
        denoiseStrength: clamp(parsed.suggestedSettings?.denoiseStrength, 0.15, 0.85, 0.4),
        filterPreset: validPreset(parsed.suggestedSettings?.filterPreset),
      },
    };
  } finally {
    for (const fp of framePaths) {
      safeUnlink(fp);
    }
  }
}

function formatSrtTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.floor((clamped - Math.floor(clamped)) * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(hours)}:${pad(mins)}:${pad(secs)},${pad(ms, 3)}`;
}

export async function generateSubtitlesWithAi(video: StoredVideo): Promise<string> {
  const ai = getGeminiClient();

  if (!video.hasAudio) {
    throw new Error('This video does not contain an audio track to transcribe.');
  }

  const audioPath = path.resolve(SCRATCH_DIR, `transcribe-${newId()}.mp3`);
  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        video.filePath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-b:a',
        '48k',
        '-t',
        '120',
        audioPath,
      ],
      { timeout: 30000 }
    );

    const audioBase64 = fs.readFileSync(audioPath).toString('base64');
    const transcription = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'audio/mp3',
                data: audioBase64,
              },
            },
            {
              text: 'Transcribe all spoken dialogue clearly.',
            },
          ],
        },
      })
    );

    const transcript = (transcription.text ?? '').trim();
    if (!transcript) {
      return '';
    }

    // Split transcript into clean readable subtitle cues across the video duration
    const words = transcript.split(/\s+/).filter(Boolean);
    const chunkSize = 7;
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += chunkSize) {
      chunks.push(words.slice(i, i + chunkSize).join(' '));
    }

    const totalDur = Math.max(2, Math.min(video.durationSec, 120));
    const segDur = totalDur / Math.max(1, chunks.length);

    return chunks
      .map((line, idx) => {
        const start = idx * segDur;
        const end = Math.min(totalDur, (idx + 1) * segDur - 0.05);
        return `${idx + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(
          Math.max(start + 0.4, end)
        )}\n${line}\n`;
      })
      .join('\n');
  } finally {
    safeUnlink(audioPath);
  }
}
