#!/usr/bin/env node
/**
 * social-reel-render.mjs (#5604, plan #5602)
 *
 * Builds the Thursday reel's MP4 ahead of its publish time and stores it in B2, where the video route
 * (/api/social/video/<reel id>, #5605) serves it. For each approved reel due soon:
 *   1. ask the sources route (bridge token) for the 10 photos' bucket keys and alt text; it answers 409 if
 *      any photo is no longer rights-cleared, and then nothing is built;
 *   2. fetch each photo from B2, fit it inside 1080 x 1920 without cropping over a blurred copy of itself;
 *   3. join the frames with ffmpeg into a vertical H.264 MP4 with a short crossfade and a silent audio track;
 *   4. stop if the file is over 25 MB; otherwise, on apply, upload it to social-reels/<reel id>.mp4.
 * Additive only: it never overwrites an existing object and never deletes anything. A dry run builds the MP4
 * (so it can be watched before the reel is approved) but uploads nothing.
 *
 * Env: SCHEDULED_CONTENT_BRIDGE_TOKEN, B2_BUCKET, B2_ENDPOINT, AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (the B2
 *      key pair, for the aws CLI), BASE_URL, OUT_DIR (default $RUNNER_TEMP/reels), REEL_ID (one reel only),
 *      APPLY, NOW (ISO, tests only)
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_POST_QUEUE, DEFAULT_REEL_QUEUE, selectRenderableReels, validateReelQueue } from './social-reel-queue.mjs';

export const LIVE_BASE_URL = 'https://www.lougehrigfanclub.com';
export const FRAME_WIDTH = 1080;
export const FRAME_HEIGHT = 1920;
export const FPS = 30;
export const CROSSFADE_SECONDS = 0.5;
export const MAX_BYTES = 25 * 1024 * 1024;
export const WINDOW_HOURS = 48;

export const reelObjectKey = (reelId) => `social-reels/${reelId}.mp4`;

/** Where a photo sits inside the frame: scaled to fit without cropping, centred. Pure. */
export function fitInside(width, height, frameW = FRAME_WIDTH, frameH = FRAME_HEIGHT) {
  const scale = Math.min(frameW / width, frameH / height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return { width: w, height: h, left: Math.round((frameW - w) / 2), top: Math.round((frameH - h) / 2), padded: w < frameW || h < frameH };
}

/** Length of a reel: each photo shows for `seconds`, and neighbours overlap by the crossfade. */
export function reelDurationSeconds(count, seconds, crossfade = CROSSFADE_SECONDS) {
  return count * seconds - (count - 1) * crossfade;
}

/** The ffmpeg filter graph that crossfades `count` frame inputs in order. */
export function buildFilterGraph(count, seconds, crossfade = CROSSFADE_SECONDS) {
  if (count < 2) return '[0:v]format=yuv420p[v]';
  const parts = [];
  let last = '[0:v]';
  for (let k = 1; k < count; k += 1) {
    const out = k === count - 1 ? '[x]' : `[x${k}]`;
    const offset = Number((k * (seconds - crossfade)).toFixed(3));
    parts.push(`${last}[${k}:v]xfade=transition=fade:duration=${crossfade}:offset=${offset}${out}`);
    last = out;
  }
  parts.push('[x]format=yuv420p[v]');
  return parts.join(';');
}

/** ffmpeg arguments for the reel: vertical H.264, 30 fps, silent AAC track, moov atom first. */
export function buildFfmpegArgs({ frames, seconds, crossfade = CROSSFADE_SECONDS, out }) {
  const args = ['-y', '-hide_banner', '-loglevel', 'error'];
  for (const frame of frames) args.push('-loop', '1', '-t', String(seconds), '-i', frame);
  args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  const total = Number(reelDurationSeconds(frames.length, seconds, crossfade).toFixed(3));
  args.push(
    '-filter_complex', buildFilterGraph(frames.length, seconds, crossfade),
    '-map', '[v]', '-map', `${frames.length}:a`,
    '-t', String(total),
    '-r', String(FPS),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-shortest',
    '-movflags', '+faststart',
    out,
  );
  return args;
}

/** The reel's photo list from the sources route. Throws a readable message on any refusal. */
export async function fetchSources(fetchImpl, baseUrl, token, reelId) {
  const res = await fetchImpl(`${baseUrl}/api/social/reel-sources/${encodeURIComponent(reelId)}`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json().catch(() => ({}));
  if (res.status === 409) throw new Error(`photo ${body.photo_id ?? '(unknown)'} is no longer rights-cleared; nothing was built`);
  if (res.status === 404) throw new Error('the sources route does not list this reel (not approved, or outside the window)');
  if (res.status === 401 || res.status === 403) throw new Error(`the sources route refused the bridge token (${res.status})`);
  if (res.status !== 200 || !Array.isArray(body.photos) || body.photos.length === 0) throw new Error(`the sources route answered ${res.status}`);
  return body.photos;
}

/**
 * One 1080 x 1920 frame: the photo fitted inside over a blurred, darkened copy of itself.
 * Optional per-photo crop (#5765) is applied before fit; the platform frame itself still never
 * trims the (already cropped) picture to fill.
 */
export async function renderFrame(buffer, sharpImpl, crop = null) {
  const sharp = sharpImpl ?? (await import('sharp')).default;
  const { applyPhotoCrop } = await import('./social-pad-variant.mjs');
  const cropped = await applyPhotoCrop(buffer, crop, async () => ({ default: sharp }));
  const background = await sharp(cropped).rotate().resize(FRAME_WIDTH, FRAME_HEIGHT, { fit: 'cover' }).blur(40).modulate({ brightness: 0.5 }).jpeg().toBuffer();
  const photo = await sharp(cropped).rotate().resize(FRAME_WIDTH, FRAME_HEIGHT, { fit: 'inside' }).toBuffer();
  return sharp(background).composite([{ input: photo, gravity: 'centre' }]).jpeg({ quality: 90 }).toBuffer();
}

function objectExists(bucket, key, endpoint, exec) {
  try {
    exec('aws', ['s3api', 'head-object', '--bucket', bucket, '--key', key, '--endpoint-url', endpoint]);
    return true;
  } catch {
    return false;
  }
}

export async function run(env = process.env, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const exec = deps.exec ?? ((cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' }));
  const write = deps.write ?? writeFileSync;
  const sizeOf = deps.sizeOf ?? ((file) => statSync(file).size);
  const frameOf = deps.frame ?? ((buffer) => renderFrame(buffer));
  const readFile = deps.readFile ?? readFileSync;
  const reelQueue = deps.reelQueue ?? JSON.parse(readFileSync(DEFAULT_REEL_QUEUE, 'utf8'));
  const postQueue = deps.postQueue ?? JSON.parse(readFileSync(DEFAULT_POST_QUEUE, 'utf8'));
  const problems = validateReelQueue(reelQueue, postQueue);
  if (problems.length > 0) throw new Error(`reel queue is invalid: ${problems.join('; ')}`);

  const apply = String(env.APPLY ?? 'false').toLowerCase() === 'true';
  const now = env.NOW ? Date.parse(env.NOW) : Date.now();
  const baseUrl = String(env.BASE_URL ?? LIVE_BASE_URL).replace(/\/$/, '');
  const token = String(env.SCHEDULED_CONTENT_BRIDGE_TOKEN ?? '').trim();
  const bucket = String(env.B2_BUCKET ?? '').trim();
  const endpoint = String(env.B2_ENDPOINT ?? '').trim();
  const outDir = String(env.OUT_DIR ?? path.join(env.RUNNER_TEMP ?? '/tmp', 'reels'));
  const only = String(env.REEL_ID ?? '').trim();

  const report = { mode: apply ? 'apply' : 'dry-run', considered: [], rendered: [], existing: [], failed: [] };
  const reels = selectRenderableReels(reelQueue, now, WINDOW_HOURS, postQueue.lateness_hours).filter((r) => !only || r.id === only);
  report.considered = reels.map((r) => r.id);
  // Nothing in the window: do nothing, and need no secret.
  if (reels.length === 0) return report;
  if (!token) throw new Error('SCHEDULED_CONTENT_BRIDGE_TOKEN is required (sources route)');
  if (!bucket || !endpoint) throw new Error('B2_BUCKET and B2_ENDPOINT are required (the photos are read from B2)');
  (deps.mkdir ?? ((dir) => mkdirSync(dir, { recursive: true })))(outDir);

  for (const reel of reels) {
    const key = reelObjectKey(reel.id);
    try {
      if (apply && objectExists(bucket, key, endpoint, exec)) {
        report.existing.push({ id: reel.id, key });
        continue;
      }
      const photos = await fetchSources(fetchImpl, baseUrl, token, reel.id);
      if (photos.length !== reel.photo_ids.length) throw new Error(`the sources route returned ${photos.length} photos, the reel lists ${reel.photo_ids.length}`);
      const frames = [];
      for (let i = 0; i < photos.length; i += 1) {
        const original = path.join(outDir, `${reel.id}-photo-${String(i + 1).padStart(2, '0')}`);
        exec('aws', ['s3', 'cp', `s3://${bucket}/${photos[i].key}`, original, '--endpoint-url', endpoint]);
        const frame = path.join(outDir, `${reel.id}-frame-${String(i + 1).padStart(2, '0')}.jpg`);
        write(frame, await frameOf(readFile(original)));
        frames.push(frame);
      }
      const out = path.join(outDir, `${reel.id}.mp4`);
      exec('ffmpeg', buildFfmpegArgs({ frames, seconds: reel.seconds_per_photo, out }));
      const bytes = sizeOf(out);
      if (bytes > MAX_BYTES) throw new Error(`the video is ${bytes} bytes, over the ${MAX_BYTES} limit; nothing was uploaded`);
      if (apply) exec('aws', ['s3', 'cp', out, `s3://${bucket}/${key}`, '--endpoint-url', endpoint, '--content-type', 'video/mp4']);
      report.rendered.push({ id: reel.id, key, out, bytes, seconds: Number(reelDurationSeconds(photos.length, reel.seconds_per_photo).toFixed(1)), uploaded: apply });
    } catch (error) {
      report.failed.push({ id: reel.id, error: String(error?.message ?? error).slice(0, 400) });
    }
  }
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      if (report.failed.length > 0) process.exit(1);
    })
    .catch((error) => {
      console.error(`ERROR: ${String(error?.message ?? error)}`);
      process.exit(1);
    });
}
