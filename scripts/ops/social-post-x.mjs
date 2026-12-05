#!/usr/bin/env node
/**
 * social-post-x.mjs (#5157, design #5143)
 *
 * Posts the due, approved posts of the reviewed queue to X through Buffer, once each.
 * Order for each post: check the ledger, create the Buffer post, read Buffer back, then
 * record the ledger row from that read-back (#5318). A Buffer `error` → ledger `failed`
 * (retryable). Confirmed send or still-sending/unknown → ledger `posted` (no second create).
 * A post already 'posted' in the ledger is never sent again. Posts earlier than the queue's
 * automation_starts_at are left to the manual process. Dry run unless APPLY=true.
 *
 * Env: BUFFER_API_KEY, SCHEDULED_CONTENT_BRIDGE_TOKEN (ledger), BASE_URL (default the live site),
 *      BUFFER_CHANNEL_ID (default the X channel GehrigFanClub), APPLY, NOW (ISO, tests only)
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BufferMcp, findFirst } from './buffer-mcp.mjs';
import { DEFAULT_QUEUE, classifyPosts, validateQueue } from './social-post-queue.mjs';
import { DEFAULT_REEL_QUEUE, selectDueReels, validateReelQueue } from './social-reel-queue.mjs';
import { appendToDay, buildEvidenceRecord, dayFilePath, latestRecords, newYorkDate, nextVersion, rightsCheckFor } from './social-evidence.mjs';

export const X_CHANNEL_ID = '6ae896c3e29c69a1713866ba';
export const LIVE_BASE_URL = 'https://www.lougehrigfanclub.com';
export const EVIDENCE_JOB = 'GitHub job "Social Post to X"';

/** Width and height of a JPEG from its first start-of-frame marker, or null. */
export function jpegSize(bytes) {
  const b = Buffer.from(bytes);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

/** Width and height of a PNG from its header, or null. */
export function pngSize(bytes) {
  const b = Buffer.from(bytes);
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || signature.some((v, i) => b[i] !== v)) return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function auditDayPath(auditDir, date) {
  return path.join(auditDir, dayFilePath(date));
}

export function readAuditDay(auditDir, date) {
  const file = auditDayPath(auditDir, date);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function writeAuditDay(auditDir, date, doc) {
  const file = auditDayPath(auditDir, date);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
}

/** The post node of a Buffer get_post reply (the reply may wrap it as { post }). */
function postNode(result) {
  return result?.post ?? result ?? {};
}

/** Reads a Buffer post back until it is sent or failed, or the tries run out. */
export async function readBackBufferPost(client, postId, { tries = 5, waitMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let node = {};
  for (let i = 0; i < tries; i += 1) {
    node = postNode(await client.callTool('get_post', { postId }));
    if (node.status === 'sent' || node.status === 'error') return node;
    if (i < tries - 1) await sleep(waitMs);
  }
  return node;
}

/** The rendered reel is always this size (social-reel-render.mjs), so the evidence record states it. */
export const REEL_VIDEO_SIZE = { width: 1080, height: 1920 };
export const REEL_VARIANT = 'reel-video';
export const FAILOVER_VARIANT = 'failover-card';

async function fetchVideoFacts(fetchImpl, baseUrl, reelId) {
  const res = await fetchImpl(`${baseUrl}/api/social/video/${reelId}`);
  if (!res.ok) throw new Error(`video address returned HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  return {
    image_url: `${baseUrl}/api/social/video/${reelId}`,
    image_sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes,
    ...REEL_VIDEO_SIZE,
  };
}

async function fetchImageFacts(fetchImpl, baseUrl, postId, node) {
  const res = await fetchImpl(`${baseUrl}/api/social/image/${postId}`);
  if (!res.ok) throw new Error(`image address returned HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const asset = (node?.assets ?? [])[0]?.image ?? {};
  const size = jpegSize(bytes) ?? pngSize(bytes) ?? { width: asset.width, height: asset.height };
  if (!size.width || !size.height) throw new Error('image width and height are unknown');
  return {
    image_url: `${baseUrl}/api/social/image/${postId}`,
    image_sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes,
    width: size.width,
    height: size.height,
    // #5680: when B2 was unavailable the route served the membership card; the record says so.
    ...(res.headers?.get?.('x-social-image') === 'failover' ? { variant: FAILOVER_VARIANT } : {}),
  };
}

/**
 * Appends one evidence record for an X post to the day file in auditDir (#5202). A retry adds an
 * attempt to the next version; an earlier version is never changed. Throws when the record cannot
 * be written, so the caller can fail loudly without posting again.
 */
export async function recordXEvidence({ auditDir, post, status, attempt, bufferPostId, node, fetchImpl, baseUrl, nowMs, note, queue, platform = 'x', job = EVIDENCE_JOB, reel = false }) {
  const date = newYorkDate(post.publish_at);
  const day = readAuditDay(auditDir, date);
  const previous = latestRecords(day).find((r) => r.post_id === post.id && r.platform === platform);
  // A reel's record carries the video's address, size and SHA-256 in the photo's image fields (variant reel-video).
  const facts = reel ? await fetchVideoFacts(fetchImpl, baseUrl, post.id) : await fetchImageFacts(fetchImpl, baseUrl, post.id, node);
  const sentAt = node?.sentAt ? new Date(node.sentAt).toISOString() : null;
  const record = buildEvidenceRecord({
    post,
    platform,
    status,
    attempts: [...(previous?.attempts ?? []), attempt],
    platformRecord: bufferPostId ? { post_id: bufferPostId, url: null, ...(status === 'confirmed' && sentAt ? { created_at_utc: sentAt } : {}) } : null,
    photo: { ...(reel ? { variant: REEL_VARIANT } : facts.variant ? { variant: facts.variant } : {}), image_url: facts.image_url, image_sha256: facts.image_sha256, image_bytes: facts.bytes.length, width: facts.width, height: facts.height },
    verified: { on: newYorkDate(new Date(nowMs).toISOString()), by: job, method: 'Buffer get_post after create_post' },
    ...(queue ? { rightsCheck: rightsCheckFor(queue, post.photo_id, new Date(nowMs).toISOString().replace('Z', '+00:00')) } : {}),
    version: nextVersion(day, post.id, platform),
    note,
  });
  writeAuditDay(auditDir, date, appendToDay(day, record));
  return { status: record.status, version: record.version };
}

/**
 * Buffer reports a failed post's error as an object, which printed as "[object Object]" in the run report and the
 * evidence record (2026-11-16, #5311). This renders any shape as readable text without the API key.
 */
export function describeBufferError(error) {
  if (error === undefined || error === null || error === '') return 'unknown';
  if (typeof error === 'string') return error.slice(0, 300);
  if (error instanceof Error) return error.message.slice(0, 300);
  if (typeof error === 'object') {
    const named = [error.message, error.code, error.type].filter((v) => typeof v === 'string' && v).join(' / ');
    if (named) return named.slice(0, 300);
    try {
      return JSON.stringify(error).slice(0, 300);
    } catch {
      return 'unreadable error object';
    }
  }
  return String(error).slice(0, 300);
}

export function evidenceStatusFor(node) {
  if (node?.status === 'sent' && node?.sentAt) return 'confirmed';
  if (node?.status === 'error') return 'failed';
  return 'handed_off';
}

/** Ledger row from a Buffer read-back (#5318). Only a Buffer error is retryable (`failed`). */
export function ledgerStatusForReadBack(node) {
  return evidenceStatusFor(node) === 'failed' ? 'failed' : 'posted';
}

/** Due posts for X that automation owns: approved, on X, time arrived, inside the window, after the start date. */
export function selectXPosts(queue, now) {
  const start = queue.automation_starts_at ? Date.parse(queue.automation_starts_at) : 0;
  return classifyPosts(queue, now).due.filter((p) => p.platforms.includes('x') && Date.parse(p.publish_at) >= start);
}

export function buildCreatePostArgs(post, channelId, baseUrl) {
  return {
    channelId,
    schedulingType: 'automatic',
    mode: 'shareNow',
    text: post.text,
    assets: [{ image: { url: `${baseUrl}/api/social/image/${post.id}`, metadata: { altText: post.alt_text } } }],
  };
}

export async function ledgerRequest(fetchImpl, baseUrl, token, path, init = {}) {
  const res = await fetchImpl(`${baseUrl}/api/social/ledger${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

export async function recordLedger(fetchImpl, baseUrl, token, row, attempts = 3) {
  let last;
  for (let i = 0; i < attempts; i += 1) {
    last = await ledgerRequest(fetchImpl, baseUrl, token, '', { method: 'POST', body: JSON.stringify(row) });
    if (last.status === 200 || last.status === 201 || last.status === 409) return last;
  }
  return last;
}

// ---- Thursday reels (#5606, plan #5602) -----------------------------------------------------------------

export const reelVideoUrl = (baseUrl, reel) => `${baseUrl}/api/social/video/${reel.id}`;

/** The shape the evidence and ledger code expects of a post, for a reel (photo 1 stands for the reel). */
export const reelAsPost = (reel) => ({
  id: reel.id,
  publish_at: reel.publish_at,
  text: reel.caption,
  photo_id: reel.photo_ids[0],
  alt_text: reel.alt_texts[0],
  platforms: reel.platforms,
});

export const reelDate = (reel) => String(reel.id).slice(0, 10);

/** The reel queue: injected in tests, else data/social-reel-queue.json (an absent file means no reels). */
export function loadReelQueue(deps = {}) {
  if (deps.reelQueue !== undefined) return deps.reelQueue;
  return existsSync(DEFAULT_REEL_QUEUE) ? JSON.parse(readFileSync(DEFAULT_REEL_QUEUE, 'utf8')) : { reels: [] };
}

/** True when the MP4 can be streamed. A one-byte ranged GET, because the video route answers GET and Range. */
export async function reelIsReady(fetchImpl, baseUrl, reel) {
  try {
    const res = await fetchImpl(reelVideoUrl(baseUrl, reel), { headers: { Range: 'bytes=0-0' } });
    return res.status === 200 || res.status === 206;
  } catch {
    return false;
  }
}

/** Approved reels that are due, list `platform`, and whose MP4 exists. A reel without its MP4 is never sent (the photo is the fallback). */
export async function selectReadyReels({ reelQueue, queue, now, platform, fetchImpl, baseUrl }) {
  const problems = validateReelQueue(reelQueue, queue);
  if (problems.length > 0) throw new Error(`reel queue is invalid: ${problems.join('; ')}`);
  const ready = [];
  for (const reel of selectDueReels(reelQueue, now, queue.lateness_hours)) {
    if (!reel.platforms.includes(platform)) continue;
    if (await reelIsReady(fetchImpl, baseUrl, reel)) ready.push(reel);
  }
  return ready;
}

/** The queue's photo posts for the reel's New York date that list `platform`. */
export const photoPostsFor = (queue, reel, platform) =>
  (queue.posts ?? []).filter((p) => newYorkDate(p.publish_at) === reelDate(reel) && p.platforms.includes(platform));

/** Reads the ledger rows of a post. Returns null when the ledger cannot be read. */
export async function ledgerRows(fetchImpl, baseUrl, token, postId) {
  const res = await ledgerRequest(fetchImpl, baseUrl, token, `?post_id=${encodeURIComponent(postId)}`);
  return res.status === 200 ? (res.body.rows ?? []) : null;
}

/** True when the ledger has a posted or handed-off row for the platform among these posts (the photo fallback went out). */
export async function photoAlreadySent(fetchImpl, baseUrl, token, posts, platform) {
  for (const p of posts) {
    const rows = await ledgerRows(fetchImpl, baseUrl, token, p.id);
    if (rows === null) return null;
    if (rows.some((r) => r.platform === platform && (r.status === 'posted' || r.status === 'handed_off'))) return true;
  }
  return false;
}

export function buildReelCreatePostArgs(reel, channelId, baseUrl) {
  return {
    channelId,
    schedulingType: 'automatic',
    mode: 'shareNow',
    text: reel.caption,
    assets: [{ video: { url: reelVideoUrl(baseUrl, reel) } }],
  };
}

export async function run(env = process.env, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const queue = deps.queue ?? JSON.parse(readFileSync(DEFAULT_QUEUE, 'utf8'));
  const problems = validateQueue(queue);
  if (problems.length > 0) throw new Error(`queue is invalid: ${problems.join('; ')}`);

  const apply = String(env.APPLY ?? 'false').toLowerCase() === 'true';
  const now = env.NOW ? Date.parse(env.NOW) : Date.now();
  const baseUrl = String(env.BASE_URL ?? LIVE_BASE_URL).replace(/\/$/, '');
  const channelId = String(env.BUFFER_CHANNEL_ID ?? X_CHANNEL_ID);
  const token = String(env.SCHEDULED_CONTENT_BRIDGE_TOKEN ?? '').trim();
  if (!token) throw new Error('SCHEDULED_CONTENT_BRIDGE_TOKEN is required (ledger)');

  const auditDir = String(env.AUDIT_DIR ?? '').trim();
  const report = { mode: apply ? 'apply' : 'dry-run', considered: [], posted: [], skipped: [], failed: [], evidence: [], reels: [] };
  const candidates = selectXPosts(queue, now);
  report.considered = candidates.map((p) => p.id);

  let client = null;
  const getClient = async () => {
    client ??= deps.client ?? new BufferMcp(String(env.BUFFER_API_KEY ?? '').trim(), fetchImpl);
    if (!deps.client) await client.initialize();
    return client;
  };
  const nowIso = () => new Date(now).toISOString();

  // Same-day evidence (#5202): one record per attempt, appended to the day file in auditDir.
  const captureEvidence = async (post, bufferPostId, node, attemptDetail, note, reportFailure = true, reel = false) => {
    const status = evidenceStatusFor(node);
    const attempt = {
      at_utc: nowIso(),
      by: EVIDENCE_JOB,
      outcome: status === 'confirmed' ? 'ok' : status === 'failed' ? 'error' : 'handed_off',
      detail: attemptDetail ?? (status === 'confirmed' ? `Buffer reports the post sent at ${node.sentAt}` : status === 'failed' ? `Buffer error: ${describeBufferError(node.error)}` : `Buffer accepted the post; status ${node?.status ?? 'unknown'} after read-back`),
    };
    const result = await recordXEvidence({ auditDir, post, status, attempt, bufferPostId, node, fetchImpl, baseUrl, nowMs: now, note, queue, reel });
    report.evidence.push({ id: post.id, ...result });
    if (status === 'failed' && reportFailure) report.failed.push({ id: post.id, step: 'buffer-send', error: describeBufferError(node?.error) });
    return result;
  };

  // Thursday reels (#5606): a ready reel goes out as a video post. If Buffer rejects the video, the day's photo
  // post goes out in this same pass (never neither). When the reel replaces the photo and the video went out, the
  // photo is not sent (never both). A rerun sends nothing twice.
  const reelQueue = loadReelQueue(deps);
  const readyReels = await selectReadyReels({ reelQueue, queue, now, platform: 'x', fetchImpl, baseUrl });
  report.reels = readyReels.map((r) => r.id);
  const replaced = new Set();
  for (const reel of readyReels) {
    const post = reelAsPost(reel);
    const photos = photoPostsFor(queue, reel, 'x');
    const suppress = () => {
      if (reel.photo_post === 'replace') for (const p of photos) replaced.add(p.id);
    };
    const rows = await ledgerRows(fetchImpl, baseUrl, token, reel.id);
    if (rows === null) {
      report.failed.push({ id: reel.id, step: 'ledger-read' });
      continue;
    }
    if (rows.some((r) => r.platform === 'x' && r.status === 'posted')) {
      report.skipped.push({ id: reel.id, reason: 'already posted' });
      suppress();
      continue;
    }
    if (reel.photo_post === 'replace') {
      const sent = await photoAlreadySent(fetchImpl, baseUrl, token, photos, 'x');
      if (sent === null) {
        report.failed.push({ id: reel.id, step: 'ledger-read' });
        continue;
      }
      if (sent) {
        report.skipped.push({ id: reel.id, reason: 'photo fallback already sent' });
        continue;
      }
    }
    if (!apply) {
      report.skipped.push({ id: reel.id, reason: 'dry run', would_post: buildReelCreatePostArgs(reel, channelId, baseUrl) });
      suppress();
      continue;
    }
    let created = null;
    let readBack = { node: {}, note: undefined };
    try {
      await getClient();
      const result = await client.callTool('create_post', buildReelCreatePostArgs(reel, channelId, baseUrl));
      const rejected = findFirst(result, 'error');
      if (rejected) throw new Error(`Buffer rejected the video: ${describeBufferError(rejected)}`);
      const platformPostId = String(findFirst(result, 'id') ?? '').slice(0, 200) || null;
      created = { platformPostId };
      if (platformPostId) {
        try {
          readBack.node = await readBackBufferPost(client, platformPostId, { sleep: deps.sleep });
        } catch (readError) {
          readBack.note = `Buffer read-back failed: ${String(readError?.message ?? readError).slice(0, 200)}`;
        }
      } else {
        readBack.note = 'Buffer did not return a post id.';
      }
      const ledgerStatus = ledgerStatusForReadBack(readBack.node);
      const recorded = await recordLedger(fetchImpl, baseUrl, token, {
        post_id: reel.id,
        platform: 'x',
        status: ledgerStatus,
        platform_post_id: platformPostId,
        ...(ledgerStatus === 'failed' ? { error: describeBufferError(readBack.node?.error) || readBack.note || 'Buffer read-back error' } : {}),
      });
      if (![200, 201, 409].includes(recorded.status)) {
        report.failed.push({ id: reel.id, step: 'ledger-write-after-post', status: recorded.status, platform_post_id: platformPostId });
      } else if (ledgerStatus === 'posted') {
        report.posted.push({ id: reel.id, platform_post_id: platformPostId, kind: 'video' });
        suppress();
      } else {
        report.failed.push({ id: reel.id, step: 'buffer-send', error: describeBufferError(readBack.node?.error) || readBack.note || 'Buffer read-back error' });
      }
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 400);
      await recordLedger(fetchImpl, baseUrl, token, { post_id: reel.id, platform: 'x', status: 'failed', error: message });
      // Not a run failure: the photo post below is the fallback and goes out in this pass.
      report.skipped.push({ id: reel.id, reason: 'video rejected, photo fallback follows', error: message });
    }
    if (auditDir && created) {
      try {
        await captureEvidence(post, created.platformPostId, readBack.node, undefined, readBack.note, true, true);
      } catch (auditError) {
        report.failed.push({ id: reel.id, step: 'audit-write', error: String(auditError?.message ?? auditError).slice(0, 300) });
      }
    }
  }

  for (const post of candidates) {
    if (replaced.has(post.id)) {
      report.skipped.push({ id: post.id, reason: 'replaced by the reel' });
      continue;
    }
    const ledger = await ledgerRequest(fetchImpl, baseUrl, token, `?post_id=${encodeURIComponent(post.id)}`);
    if (ledger.status !== 200) {
      report.failed.push({ id: post.id, step: 'ledger-read', status: ledger.status });
      continue;
    }
    if ((ledger.body.rows ?? []).some((r) => r.platform === 'x' && r.status === 'posted')) {
      report.skipped.push({ id: post.id, reason: 'already posted' });
      if (apply && auditDir) {
        // A post Buffer was still sending at the last read is checked again on the next tick.
        try {
          const day = readAuditDay(auditDir, newYorkDate(post.publish_at));
          const previous = latestRecords(day).find((r) => r.post_id === post.id && r.platform === 'x');
          if (previous?.status === 'handed_off' && previous.platform_record?.post_id) {
            const node = await readBackBufferPost(await getClient(), previous.platform_record.post_id, { tries: 1, sleep: deps.sleep });
            if (evidenceStatusFor(node) !== 'handed_off') await captureEvidence(post, previous.platform_record.post_id, node);
          }
        } catch (error) {
          report.failed.push({ id: post.id, step: 'audit-write', error: String(error?.message ?? error).slice(0, 300) });
        }
      }
      continue;
    }
    if (!apply) {
      report.skipped.push({
        id: post.id,
        reason: 'dry run',
        would_post: buildCreatePostArgs(post, channelId, baseUrl),
        would_record: { file: dayFilePath(newYorkDate(post.publish_at)), status: 'confirmed, failed or handed_off, from the Buffer read-back' },
      });
      continue;
    }
    let created = null;
    let readBack = { node: {}, note: undefined };
    try {
      await getClient();
      const result = await client.callTool('create_post', buildCreatePostArgs(post, channelId, baseUrl));
      const platformPostId = String(findFirst(result, 'id') ?? '').slice(0, 200) || null;
      created = { platformPostId };
      if (platformPostId) {
        try {
          readBack.node = await readBackBufferPost(client, platformPostId, { sleep: deps.sleep });
        } catch (readError) {
          readBack.note = `Buffer read-back failed: ${String(readError?.message ?? readError).slice(0, 200)}`;
        }
      } else {
        readBack.note = 'Buffer did not return a post id.';
      }
      const ledgerStatus = ledgerStatusForReadBack(readBack.node);
      const recorded = await recordLedger(fetchImpl, baseUrl, token, {
        post_id: post.id,
        platform: 'x',
        status: ledgerStatus,
        platform_post_id: platformPostId,
        ...(ledgerStatus === 'failed' ? { error: describeBufferError(readBack.node?.error) || readBack.note || 'Buffer read-back error' } : {}),
      });
      if (![200, 201, 409].includes(recorded.status)) {
        report.failed.push({ id: post.id, step: 'ledger-write-after-post', status: recorded.status, platform_post_id: platformPostId });
      } else if (ledgerStatus === 'posted') {
        report.posted.push({ id: post.id, platform_post_id: platformPostId });
      } else {
        report.failed.push({ id: post.id, step: 'buffer-send', error: describeBufferError(readBack.node?.error) || readBack.note || 'Buffer read-back error' });
      }
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 400);
      await recordLedger(fetchImpl, baseUrl, token, { post_id: post.id, platform: 'x', status: 'failed', error: message });
      report.failed.push({ id: post.id, step: 'buffer', error: message });
      if (auditDir && !created) {
        try {
          await captureEvidence(post, null, { status: 'error', error: message }, `Buffer call failed: ${message}`, undefined, false);
        } catch (auditError) {
          report.failed.push({ id: post.id, step: 'audit-write', error: String(auditError?.message ?? auditError).slice(0, 300) });
        }
      }
    }
    if (auditDir && created) {
      try {
        // reportFailure false when ledger already recorded buffer-send failure above
        const alreadyFailed = ledgerStatusForReadBack(readBack.node) === 'failed';
        await captureEvidence(post, created.platformPostId, readBack.node, undefined, readBack.note, !alreadyFailed);
      } catch (auditError) {
        report.failed.push({ id: post.id, step: 'audit-write', error: String(auditError?.message ?? auditError).slice(0, 300) });
      }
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
      console.error(`ERROR: ${String(error?.message ?? error).replaceAll(process.env.BUFFER_API_KEY || '\u0000', '[redacted]')}`);
      process.exit(1);
    });
}
