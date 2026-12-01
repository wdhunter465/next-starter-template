#!/usr/bin/env node
/**
 * social-post-pinterest.mjs (#5600; same shape as the X sender, social-post-x.mjs, #5157)
 *
 * Posts the due, approved posts of the reviewed queue to Pinterest through Buffer, once each. Pinterest used
 * to be handed to Zapier; Zapier needs a paid plan for Pinterest, so Buffer sends it from GitHub like X.
 * Order for each post: check the ledger, create the Buffer post, record the ledger row, read the post back and
 * append the evidence record. A post whose Pinterest ledger row is already 'posted' or 'handed_off' (the old
 * Zapier hand-off, or a pin sent by hand) is never sent again, because the ledger never overwrites either.
 * Dry run unless APPLY=true.
 *
 * The board is found by NAME in the Buffer channel at run time, so no board id or channel id is a new variable or
 * secret. The Buffer key is the one the X sender already uses.
 *
 * Env: BUFFER_API_KEY, SCHEDULED_CONTENT_BRIDGE_TOKEN (ledger), BASE_URL (default the live site),
 *      BUFFER_PINTEREST_CHANNEL_ID (default the channel lougehrigfanclub), BUFFER_PINTEREST_BOARD (default the board
 *      lougehrigfanclub), AUDIT_DIR (evidence), APPLY, NOW (ISO, tests only)
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BufferMcp, findFirst } from './buffer-mcp.mjs';
import { DEFAULT_QUEUE, classifyPosts, validateQueue } from './social-post-queue.mjs';
import { dayFilePath, latestRecords, newYorkDate } from './social-evidence.mjs';
import {
  LIVE_BASE_URL, describeBufferError, evidenceStatusFor, ledgerRequest, readAuditDay, readBackBufferPost, recordLedger, recordXEvidence,
} from './social-post-x.mjs';

export const PINTEREST_CHANNEL_ID = '6b0ef4968541f09ecb0b84e4';
export const PINTEREST_BOARD_NAME = 'lougehrigfanclub';
export const PIN_TITLE = 'Lou Gehrig Fan Club';
export const PIN_LINK = 'https://lougehrigfanclub.com';
export const EVIDENCE_JOB = 'GitHub job "Social Post to X" (Pinterest step)';
const BOARD_PLACEHOLDER = '<looked up by board name from the Buffer channel at run time>';

/** Due posts for Pinterest that automation owns: approved, on Pinterest, time arrived, inside the window, after the start date. */
export function selectPinterestPosts(queue, now) {
  const start = queue.automation_starts_at ? Date.parse(queue.automation_starts_at) : 0;
  return classifyPosts(queue, now).due.filter((p) => p.platforms.includes('pinterest') && Date.parse(p.publish_at) >= start);
}

/** The service id of the board with this name in a Buffer get_channel reply, or null. */
export function findBoardServiceId(channelReply, boardName) {
  const boards = findFirst(channelReply, 'boards');
  const list = Array.isArray(boards) ? boards : [];
  const hit = list.find((b) => String(b?.name ?? '').toLowerCase() === String(boardName).toLowerCase());
  return hit?.serviceId ? String(hit.serviceId) : null;
}

export function buildPinterestPostArgs(post, channelId, baseUrl, boardServiceId) {
  return {
    channelId,
    schedulingType: 'automatic',
    mode: 'shareNow',
    text: post.text,
    // The original photo, not the padded Instagram or Facebook variant: Pinterest takes tall images.
    assets: [{ image: { url: `${baseUrl}/api/social/image/${post.id}`, metadata: { altText: post.alt_text } } }],
    metadata: { pinterest: { boardServiceId, title: PIN_TITLE, url: PIN_LINK } },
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
  const channelId = String(env.BUFFER_PINTEREST_CHANNEL_ID ?? PINTEREST_CHANNEL_ID);
  const boardName = String(env.BUFFER_PINTEREST_BOARD ?? PINTEREST_BOARD_NAME);
  const token = String(env.SCHEDULED_CONTENT_BRIDGE_TOKEN ?? '').trim();
  if (!token) throw new Error('SCHEDULED_CONTENT_BRIDGE_TOKEN is required (ledger)');

  const auditDir = String(env.AUDIT_DIR ?? '').trim();
  const report = { mode: apply ? 'apply' : 'dry-run', considered: [], posted: [], skipped: [], failed: [], evidence: [] };
  const candidates = selectPinterestPosts(queue, now);
  report.considered = candidates.map((p) => p.id);

  let client = null;
  const getClient = async () => {
    client ??= deps.client ?? new BufferMcp(String(env.BUFFER_API_KEY ?? '').trim(), fetchImpl);
    if (!deps.client) await client.initialize();
    return client;
  };
  const nowIso = () => new Date(now).toISOString();

  const captureEvidence = async (post, bufferPostId, node, attemptDetail, note, reportFailure = true) => {
    const status = evidenceStatusFor(node);
    const attempt = {
      at_utc: nowIso(),
      by: EVIDENCE_JOB,
      outcome: status === 'confirmed' ? 'ok' : status === 'failed' ? 'error' : 'handed_off',
      detail: attemptDetail ?? (status === 'confirmed' ? `Buffer reports the pin sent at ${node.sentAt}` : status === 'failed' ? `Buffer error: ${describeBufferError(node.error)}` : `Buffer accepted the pin; status ${node?.status ?? 'unknown'} after read-back`),
    };
    const result = await recordXEvidence({ auditDir, post, status, attempt, bufferPostId, node, fetchImpl, baseUrl, nowMs: now, note, queue, platform: 'pinterest', job: EVIDENCE_JOB });
    report.evidence.push({ id: post.id, ...result });
    if (status === 'failed' && reportFailure) report.failed.push({ id: post.id, step: 'buffer-send', error: describeBufferError(node?.error) });
    return result;
  };

  let boardServiceId = null;
  const resolveBoard = async () => {
    if (boardServiceId) return boardServiceId;
    const reply = await (await getClient()).callTool('get_channel', { channelId });
    boardServiceId = findBoardServiceId(reply, boardName);
    if (!boardServiceId) throw new Error(`Pinterest board "${boardName}" was not found in the Buffer channel`);
    return boardServiceId;
  };

  for (const post of candidates) {
    const ledger = await ledgerRequest(fetchImpl, baseUrl, token, `?post_id=${encodeURIComponent(post.id)}`);
    if (ledger.status !== 200) {
      report.failed.push({ id: post.id, step: 'ledger-read', status: ledger.status });
      continue;
    }
    const row = (ledger.body.rows ?? []).find((r) => r.platform === 'pinterest' && (r.status === 'posted' || r.status === 'handed_off'));
    if (row) {
      report.skipped.push({ id: post.id, reason: row.status === 'posted' ? 'already posted' : 'already handed off (not sent again)' });
      if (apply && auditDir && row.status === 'posted') {
        // A pin Buffer was still sending at the last read is checked again on the next tick.
        try {
          const day = readAuditDay(auditDir, newYorkDate(post.publish_at));
          const previous = latestRecords(day).find((r) => r.post_id === post.id && r.platform === 'pinterest');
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
        would_post: buildPinterestPostArgs(post, channelId, baseUrl, BOARD_PLACEHOLDER),
        would_record: { file: dayFilePath(newYorkDate(post.publish_at)), status: 'confirmed, failed or handed_off, from the Buffer read-back' },
      });
      continue;
    }
    let created = null;
    try {
      await getClient();
      const serviceId = await resolveBoard();
      const result = await client.callTool('create_post', buildPinterestPostArgs(post, channelId, baseUrl, serviceId));
      const platformPostId = String(findFirst(result, 'id') ?? '').slice(0, 200) || null;
      created = { platformPostId };
      const recorded = await recordLedger(fetchImpl, baseUrl, token, { post_id: post.id, platform: 'pinterest', status: 'posted', platform_post_id: platformPostId });
      if (![200, 201, 409].includes(recorded.status)) {
        report.failed.push({ id: post.id, step: 'ledger-write-after-post', status: recorded.status, platform_post_id: platformPostId });
      } else {
        report.posted.push({ id: post.id, platform_post_id: platformPostId });
      }
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 400);
      await recordLedger(fetchImpl, baseUrl, token, { post_id: post.id, platform: 'pinterest', status: 'failed', error: message });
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
