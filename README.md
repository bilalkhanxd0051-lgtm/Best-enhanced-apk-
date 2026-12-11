# KAPTAAN AI VIDEO ENHANCER

**One Click. Crystal Clear. Ultra HD 4K.**

An online AI video restoration, 4K upscaling, and editing studio powered by Express, FFmpeg (`libx264`, `libvidstab`, `libzimg`, `cas`, `hqdn3d`, `bilateral`, `deblock`), and Gemini multimodal video/audio intelligence (`@google/genai`).

## Prerequisites

- **Node.js** `>= 20.0.0` (tested on Node 22)
- **FFmpeg** and **FFprobe** compiled with `libx264`, `libvidstab`, `libzimg`, `libfreetype`, `libass` (verified in container `/usr/bin/ffmpeg`)
- **GEMINI_API_KEY** environment variable (set in `.env` or deployment secret manager)

## Local Development

```bash
npm install
npm run dev
```

The app runs on `http://0.0.0.0:3000`.

## Production Build & Deployment

1. Build the Vite frontend bundle:
   ```bash
   npm run build
   ```
2. Start the production Express server on port 3000:
   ```bash
   NODE_ENV=production npm start
   ```

## Architecture & Limits

- **Video Pipeline (`server/processor.ts`)**: Real multi-stage FFmpeg processing with SSE live progress (`-progress pipe:1`), 2-pass VidStab stabilization, Spline36 720p/1080p/2K/4K upscaling, Contrast Adaptive Sharpening, trim/cut, multi-clip `xfade` merging, speed control, audio mixing, and `.srt` / `drawtext` burning.
- **AI Intelligence (`server/aiAnalyzer.ts`)**: Extracts keyframes for `gemini-4-hydrogen` scene diagnosis & enhancement calibration, and `gemini-3.5-transcribe` for automated `.srt` subtitle generation.
- **Temporary File Hygiene (`server/storage.ts`)**: Confined strictly to OS temp storage with UUID filenames, path validation, and automatic 25-minute TTL cleanup.
- **Free Limits**: Up to 250 MB and 180 seconds per clip, zero watermarks.
