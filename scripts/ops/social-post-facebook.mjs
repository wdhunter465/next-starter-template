#!/usr/bin/env node
/**
 * social-post-facebook.mjs (#6292; same shape as the Pinterest sender, social-post-pinterest.mjs, #5600)
 *
 * Posts the due, approved posts of the reviewed queue to the Facebook Page through Buffer, once each. Facebook used
 * to be handed to a Zap; Product Authority moved the Page from Zapier to Buffer on 2026-12-22, so Buffer sends it from
 * GitHub like X and Pinterest. Order for each post: check the ledger, create the Buffer post, record the ledger row,
 * read the post back and append the evidence record. A post whose Facebook ledger row is already 'posted' is never sent
 * again. A 'handed_off' row (the old Zap hand-off) does not count as sent: the Zap is gone, so nothing posted it.
 * Dry run unless APPLY=true.
 *
 * The Buffer key is the one the X and Pinterest senders already use. The channel is found by id (default the Page).
 *
 * Env: BUFFER_API_KEY, SCHEDULED_CONTENT_BRIDGE_TOKEN (ledger), BASE_URL (default the live site),
 *      BUFFER_FACEBOOK_CHANNEL_ID (default the Page channel), AUDIT_DIR (evidence), APPLY, NOW (ISO, tests only)
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BufferMcp, findFirst } from './buffer-mcp.mjs';
import { DEFAULT_QUEUE, classifyPosts, validateQueue } from './social-post-queue.mjs';
import { dayFilePath, latestRecords, newYorkDate } from './social-evidence.mjs';
import {
  LIVE_BASE_URL, describeBufferError, evidenceStatusFor, ledgerRequest, ledgerRows, ledgerStatusForReadBack, loadReelQueue, photoAlreadySent,
  photoPostsFor, readAuditDay, readBackBufferPost, recordLedger, recordXEvidence, reelAsPost, reelVideoUrl, selectReadyReels,
} from './social-post-x.mjs';

export const FACEBOOK_CHANNEL_ID = '6b2a8c9c01be4a856cb28c6a';
export const EVIDENCE_JOB = 'GitHub job "Social Post to X" (Facebook step)';

/** Due posts for Facebook that automation owns: approved, on Facebook, time arrived, inside the window, after the start date. */
export function selectFacebookPosts(queue, now) {
  const start = queue.automation_starts_at ? Date.parse(queue.automation_starts_at) : 0;
  return classifyPosts(queue, now).due.filter((p) => p.platforms.includes('facebook') && Date.parse(p.publish_at) >= start);
}

/** Facebook penalizes posts that carry a URL (#6404), so the website line is plain words with no link. */
export const FACEBOOK_WEBSITE_LINE = 'Check out the website: LouGehrigFanClub.com';

export function facebookText(text) {
  const cta = /\s*Explore his story with the Lou Gehrig Fan Club(?:\.\s*Find us at\s*|:\s*)(?:https?:\/\/)?(?:www\.)?lougehrigfanclub\.com\/?\.?\s*$/i;
  let out = String(text ?? '');
  out = cta.test(out) ? out.replace(cta, `\n\n${FACEBOOK_WEBSITE_LINE}`) : out;
  // Any other link to the site becomes the plain-words form; no protocol is left in the text.
  return out.replace(/https?:\/\/(?:www\.)?lougehrigfanclub\.com\/?\S*/gi, 'LouGehrigFanClub.com');
}

export function buildFacebookPostArgs(post, channelId, baseUrl) {
  return {
    channelId,
    schedulingType: 'automatic',
    mode: 'shareNow',
    text: facebookText(post.text),
    // The padded Facebook variant (#5196/#5291), the same image the Zap used.
    assets: [{ image: { url: `${baseUrl}/api/social/image/${post.id}?for=facebook`, metadata: { altText: post.alt_text } } }],
    metadata: { facebook: { type: 'post' } },
  };
}

/** A Facebook reel (#6295): the reel's MP4 as a Buffer Facebook reel with the reel's caption. */
export function buildFacebookReelArgs(reel, channelId, baseUrl) {
  return {
    channelId,
    schedulingType: 'automatic',
    mode: 'shareNow',
    text: reel.caption,
    assets: [{ video: { url: reelVideoUrl(baseUrl, reel) } }],
    metadata: { facebook: { type: 'reel' } },
  };
}

/**
 * The Facebook image is the padded copy of the photo (#5196). When that copy is missing the image route serves the
 * membership card instead (#5680, header X-Social-Image: failover). A post must never go out with that stand-in
 * (#6404), so the sender checks first and holds the post; the next tick tries again.
 */
export async function facebookImageReady(fetchImpl, post, baseUrl) {
  try {
    const res = await fetchImpl(`${baseUrl}/api/social/image/${post.id}?for=facebook`);
    await res.body?.cancel?.();
    if (!res.ok) return { ready: false, reason: `image route returned ${res.status}` };
    if (String(res.headers?.get?.('x-social-image') ?? '').toLowerCase() === 'failover') {
      return { ready: false, reason: 'image route served the membership-card failover (padded copy missing)' };
    }
    return { ready: true };
  } catch (error) {
    return { ready: false, reason: `image check failed: ${String(error?.message ?? error).slice(0, 120)}` };
  }
}

/** A held post becomes a failure once it has waited this long, so Operations hears about it. */
export const IMAGE_HOLD_FAIL_AFTER_MS = 60 * 60 * 1000;

export async function run(env = process.env, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const queue = deps.queue ?? JSON.parse(readFileSync(DEFAULT_QUEUE, 'utf8'));
  const problems = validateQueue(queue);
  if (problems.length > 0) throw new Error(`queue is invalid: ${problems.join('; ')}`);

  const apply = String(env.APPLY ?? 'false').toLowerCase() === 'true';
  const now = env.NOW ? Date.parse(env.NOW) : Date.now();
  const baseUrl = String(env.BASE_URL ?? LIVE_BASE_URL).replace(/\/$/, '');
  const channelId = String(env.BUFFER_FACEBOOK_CHANNEL_ID ?? FACEBOOK_CHANNEL_ID);
  const token = String(env.SCHEDULED_CONTENT_BRIDGE_TOKEN ?? '').trim();
  if (!token) throw new Error('SCHEDULED_CONTENT_BRIDGE_TOKEN is required (ledger)');

  const auditDir = String(env.AUDIT_DIR ?? '').trim();
  const report = { mode: apply ? 'apply' : 'dry-run', considered: [], posted: [], skipped: [], failed: [], evidence: [], reels: [] };
  const candidates = selectFacebookPosts(queue, now);
  report.considered = candidates.map((p) => p.id);

  let client = null;
  const getClient = async () => {
    client ??= deps.client ?? new BufferMcp(String(env.BUFFER_API_KEY ?? '').trim(), fetchImpl);
    if (!deps.client) await client.initialize();
    return client;
  };
  const nowIso = () => new Date(now).toISOString();

  const captureEvidence = async (post, bufferPostId, node, attemptDetail, note, reportFailure = true, reel = false) => {
    const status = evidenceStatusFor(node);
    const attempt = {
      at_utc: nowIso(),
      by: EVIDENCE_JOB,
      outcome: status === 'confirmed' ? 'ok' : status === 'failed' ? 'error' : 'handed_off',
      detail: attemptDetail ?? (status === 'confirmed' ? `Buffer reports the post sent at ${node.sentAt}` : status === 'failed' ? `Buffer error: ${describeBufferError(node.error)}` : `Buffer accepted the post; status ${node?.status ?? 'unknown'} after read-back`),
    };
    const result = await recordXEvidence({ auditDir, post, status, attempt, bufferPostId, node, fetchImpl, baseUrl, nowMs: now, note, queue, platform: 'facebook', job: EVIDENCE_JOB, reel });
    report.evidence.push({ id: post.id, ...result });
    if (status === 'failed' && reportFailure) report.failed.push({ id: post.id, step: 'buffer-send', error: describeBufferError(node?.error) });
    return result;
  };

  // Thursday reels (#6295): a ready reel that lists Facebook goes out as a Facebook reel. If Buffer rejects the video, the
  // day's photo post goes out in this same pass (never neither). When the reel replaces the photo and the reel went out,
  // the photo is not sent (never both). A rerun sends nothing twice.
  const reelQueue = loadReelQueue(deps);
  const readyReels = await selectReadyReels({ reelQueue, queue, now, platform: 'facebook', fetchImpl, baseUrl });
  report.reels = readyReels.map((r) => r.id);
  const replaced = new Set();
  for (const reel of readyReels) {
    const reelPost = reelAsPost(reel);
    const photos = photoPostsFor(queue, reel, 'facebook');
    const suppress = () => {
      if (reel.photo_post === 'replace') for (const p of photos) replaced.add(p.id);
    };
    const rows = await ledgerRows(fetchImpl, baseUrl, token, reel.id);
    if (rows === null) {
      report.failed.push({ id: reel.id, step: 'ledger-read' });
      continue;
    }
    if (rows.some((r) => r.platform === 'facebook' && r.status === 'posted')) {
      report.skipped.push({ id: reel.id, reason: 'already posted' });
      suppress();
      continue;
    }
    if (reel.photo_post === 'replace') {
      const sent = await photoAlreadySent(fetchImpl, baseUrl, token, photos, 'facebook');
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
      report.skipped.push({ id: reel.id, reason: 'dry run', would_post: buildFacebookReelArgs(reel, channelId, baseUrl) });
      suppress();
      continue;
    }
    let created = null;
    const readBack = { node: {}, note: undefined };
    try {
      await getClient();
      const result = await client.callTool('create_post', buildFacebookReelArgs(reel, channelId, baseUrl));
      const rejected = findFirst(result, 'error');
      if (rejected) throw new Error(`Buffer rejected the reel: ${describeBufferError(rejected)}`);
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
        platform: 'facebook',
        status: ledgerStatus,
        platform_post_id: platformPostId,
        ...(ledgerStatus === 'failed' ? { error: describeBufferError(readBack.node?.error) || readBack.note || 'Buffer read-back error' } : {}),
      });
      if (![200, 201, 409].includes(recorded.status)) {
        report.failed.push({ id: reel.id, step: 'ledger-write-after-post', status: recorded.status, platform_post_id: platformPostId });
      } else if (ledgerStatus === 'posted') {
        report.posted.push({ id: reel.id, platform_post_id: platformPostId, kind: 'reel' });
        suppress();
      } else {
        report.failed.push({ id: reel.id, step: 'buffer-send', error: describeBufferError(readBack.node?.error) || readBack.note || 'Buffer read-back error' });
      }
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 400);
      await recordLedger(fetchImpl, baseUrl, token, { post_id: reel.id, platform: 'facebook', status: 'failed', error: message });
      // Not a run failure: the photo post below is the fallback and goes out in this pass.
      report.skipped.push({ id: reel.id, reason: 'reel rejected, photo fallback follows', error: message });
    }
    if (auditDir && created) {
      try {
        await captureEvidence(reelPost, created.platformPostId, readBack.node, undefined, readBack.note, true, true);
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
    const row = (ledger.body.rows ?? []).find((r) => r.platform === 'facebook' && r.status === 'posted');
    if (row) {
      report.skipped.push({ id: post.id, reason: 'already posted' });
      if (apply && auditDir) {
        // A post Buffer was still sending at the last read is checked again on the next tick.
        try {
          const day = readAuditDay(auditDir, newYorkDate(post.publish_at));
          const previous = latestRecords(day).find((r) => r.post_id === post.id && r.platform === 'facebook');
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
        would_post: buildFacebookPostArgs(post, channelId, baseUrl),
        would_record: { file: dayFilePath(newYorkDate(post.publish_at)), status: 'confirmed, failed or handed_off, from the Buffer read-back' },
      });
      continue;
    }
    const image = await facebookImageReady(fetchImpl, post, baseUrl);
    if (!image.ready) {
      // Not recorded in the ledger, so the next tick tries again (#6404).
      if (now - Date.parse(post.publish_at) > IMAGE_HOLD_FAIL_AFTER_MS) report.failed.push({ id: post.id, step: 'image-not-ready', error: image.reason });
      else report.skipped.push({ id: post.id, reason: `held: ${image.reason}` });
      continue;
    }
    let created = null;
    try {
      await getClient();
      const result = await client.callTool('create_post', buildFacebookPostArgs(post, channelId, baseUrl));
      const platformPostId = String(findFirst(result, 'id') ?? '').slice(0, 200) || null;
      created = { platformPostId };
      const recorded = await recordLedger(fetchImpl, baseUrl, token, { post_id: post.id, platform: 'facebook', status: 'posted', platform_post_id: platformPostId });
      if (![200, 201, 409].includes(recorded.status)) {
        report.failed.push({ id: post.id, step: 'ledger-write-after-post', status: recorded.status, platform_post_id: platformPostId });
      } else {
        report.posted.push({ id: post.id, platform_post_id: platformPostId });
      }
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 400);
      await recordLedger(fetchImpl, baseUrl, token, { post_id: post.id, platform: 'facebook', status: 'failed', error: message });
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
        let node = {};
        let note;
        if (created.platformPostId) {
          try {
            node = await readBackBufferPost(client, created.platformPostId, { sleep: deps.sleep });
          } catch (readError) {
            note = `Buffer read-back failed: ${String(readError?.message ?? readError).slice(0, 200)}`;
          }
        } else {
          note = 'Buffer did not return a post id.';
        }
        await captureEvidence(post, created.platformPostId, node, undefined, note);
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
