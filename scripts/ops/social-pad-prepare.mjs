#!/usr/bin/env node
/**
 * Before the hand-off job opens an Instagram or Facebook Issue, make sure the padded variant of the post's photo
 * exists in the bucket (#5196). Fetches the original from the site (only possible once the post is
 * public), pads it (never crops), and uploads it to social-variants/instagram/<photo id>.jpg.
 * Additive only: it never overwrites an existing variant and never deletes anything.
 * Dry run (APPLY not true) reports what it would build and uploads nothing.
 *
 * Soft-fail (#5704): this script still exits non-zero when a variant fails to build, but the Zapier
 * hand-off workflow marks the prepare step continue-on-error so a B2/image 502 cannot skip the day's
 * Facebook/Instagram Issues. Missing variants are served as the membership-card failover (#5680).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { selectDispatchPosts } from './social-post-dispatch.mjs';
import { renderInstagramVariant, variantKey } from './social-pad-variant.mjs';

const DEFAULT_QUEUE = new URL('../../data/social-post-queue.json', import.meta.url);
const LIVE_BASE_URL = 'https://www.lougehrigfanclub.com';
const TRANSIENT_FETCH = new Set([502, 503, 504]);
const FETCH_ATTEMPTS = 3;

/** One transient 5xx must not fail the job. A 4xx fails on the first response (#5571). */
export async function fetchOriginal(fetchImpl, url, sleep) {
  let status = 0;
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt++) {
    const res = await fetchImpl(url);
    if (res.ok) return res;
    status = res.status;
    if (!TRANSIENT_FETCH.has(status) || attempt === FETCH_ATTEMPTS) break;
    await sleep(250 * attempt);
  }
  throw new Error(`original fetch ${status}`);
}

/**
 * The original photo. The social image route answers 404 until a post's publish time (#5156), so a copy built ahead of
 * time (#6404) takes the same stored photo from the public photo route, which is the same bytes.
 */
export async function fetchOriginalFor(fetchImpl, baseUrl, postId, photoId, sleep) {
  try {
    return await fetchOriginal(fetchImpl, `${baseUrl}/api/social/image/${postId}`, sleep);
  } catch (error) {
    if (!String(error?.message ?? error).endsWith(' 404')) throw error;
    return fetchOriginal(fetchImpl, `${baseUrl}/api/photo-media/${Number(photoId)}`, sleep);
  }
}

/** Photos that need a variant: the cleared photo of each due post that lists Instagram or Facebook, once each. */
/** Build the padded copy ahead of the post (#6404): the Facebook post goes out before the hand-off run, so posts due within this window are prepared too. */
export const LOOKAHEAD_MS = 30 * 3_600_000;

export function photosNeedingVariant(queue, now) {
  const seen = new Map();
  const start = queue.automation_starts_at ? Date.parse(queue.automation_starts_at) : 0;
  const upcoming = (queue.posts ?? []).filter((p) => {
    const at = Date.parse(p.publish_at);
    return p.status === 'approved' && at > now && at <= now + LOOKAHEAD_MS && at >= start;
  });
  for (const post of [...selectDispatchPosts(queue, now), ...upcoming]) {
    if ((post.platforms?.includes('instagram') || post.platforms?.includes('facebook')) && !seen.has(post.photo_id)) seen.set(post.photo_id, post.id);
  }
  return [...seen].map(([photoId, postId]) => ({ photoId, postId }));
}

function awsExists(bucket, key, endpoint, exec) {
  try {
    exec('aws', ['s3api', 'head-object', '--bucket', bucket, '--key', key, '--endpoint-url', endpoint]);
    return true;
  } catch {
    return false;
  }
}

export async function run(env = process.env, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const exec = deps.exec ?? ((cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' }));
  const render = deps.render ?? renderInstagramVariant;
  const queue = deps.queue ?? JSON.parse(readFileSync(DEFAULT_QUEUE, 'utf8'));
  const apply = String(env.APPLY ?? 'false').toLowerCase() === 'true';
  const now = env.NOW ? Date.parse(env.NOW) : Date.now();
  const baseUrl = String(env.BASE_URL ?? LIVE_BASE_URL).replace(/\/$/, '');
  const bucket = String(env.B2_BUCKET ?? '').trim();
  const endpoint = String(env.B2_ENDPOINT ?? '').trim();
  const report = { mode: apply ? 'apply' : 'dry-run', built: [], existing: [], would_build: [], failed: [] };

  for (const { photoId, postId } of photosNeedingVariant(queue, now)) {
    const key = variantKey('instagram', photoId);
    if (apply && (!bucket || !endpoint)) throw new Error('B2_BUCKET and B2_ENDPOINT are required to apply');
    if (apply && awsExists(bucket, key, endpoint, exec)) {
      report.existing.push({ photo_id: photoId, key });
      continue;
    }
    if (!apply) {
      report.would_build.push({ photo_id: photoId, post_id: postId, key });
      continue;
    }
    try {
      const res = await fetchOriginalFor(fetchImpl, baseUrl, postId, photoId, sleep);
      const { buffer, geometry } = await render(Buffer.from(await res.arrayBuffer()));
      const tmp = `${env.RUNNER_TEMP ?? '/tmp'}/ig-${photoId}.jpg`;
      (deps.write ?? writeFileSync)(tmp, buffer);
      exec('aws', ['s3', 'cp', tmp, `s3://${bucket}/${key}`, '--endpoint-url', endpoint, '--content-type', 'image/jpeg']);
      report.built.push({ photo_id: photoId, key, frame: geometry.frame, padded: geometry.padded });
    } catch (error) {
      report.failed.push({ photo_id: photoId, key, error: String(error?.message ?? error) });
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
