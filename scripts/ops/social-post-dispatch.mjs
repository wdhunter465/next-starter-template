#!/usr/bin/env node
/**
 * social-post-dispatch.mjs (#5173, supersedes the RSS feed path of #5158)
 *
 * At each post's publish time, hands the post to Zapier for Instagram by opening one
 * GitHub Issue per platform. Pinterest is no longer handed to Zapier (a paid plan is needed); it is sent
 * through Buffer by social-post-pinterest.mjs (#5600), like X. A Zap per platform watches for its
 * labelled Issue (GitHub "New Labeled Issue") and posts it through the existing connection.
 * Issue title = the post's image address; Issue body = the post text exactly. Those two are
 * the only fields a Zap maps, so there is nothing to get wrong. X and Pinterest are sent through Buffer by
 * social-post-x.mjs and social-post-pinterest.mjs.
 *
 * Idempotent: the ledger (and a search of existing Issues) stops a second hand-off.
 * Dry run unless APPLY=true.
 *
 * Zapier Free (#5321): the project uses the Free plan, which has no Filter step. Each Zap uses the GitHub
 * "New Labeled Issue" trigger (or "New Issue Matching Search") set to its own social:<platform> label, so all
 * hand-offs open in this repository and no extra repositories are needed. SOCIAL_HANDOFF_REPO_<PLATFORM> and
 * SOCIAL_HANDOFF_TOKEN still work if ever set, but are not used and need not be configured.
 *
 * Env: GITHUB_TOKEN, GITHUB_REPOSITORY, SOCIAL_HANDOFF_TOKEN, SOCIAL_HANDOFF_REPO_<PLATFORM>,
 *      SCHEDULED_CONTENT_BRIDGE_TOKEN, BASE_URL, APPLY, NOW (tests)
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DEFAULT_CALENDAR, DEFAULT_QUEUE, classifyPosts, validateMessaging, validateQueue } from './social-post-queue.mjs';
import { LIVE_BASE_URL, loadReelQueue, photoAlreadySent, photoPostsFor, recordLedger, reelVideoUrl, selectReadyReels } from './social-post-x.mjs';

// Facebook moved from Zapier to Buffer on 2026-12-22 (#6292): it is sent by social-post-facebook.mjs, not handed off.
export const ZAP_PLATFORMS = ['instagram'];
export const POST_LABEL = 'social-post';

export const platformLabel = (platform) => `social:${platform}`;

export function selectDispatchPosts(queue, now) {
  const start = queue.automation_starts_at ? Date.parse(queue.automation_starts_at) : 0;
  return classifyPosts(queue, now).due.filter((p) => Date.parse(p.publish_at) >= start);
}

export function buildIssue(post, platform, baseUrl) {
  // Instagram and Facebook get the same padded variant (#5196/#5291); the other platforms get the original photo.
  const suffix = platform === 'instagram' || platform === 'facebook' ? `?for=${platform}` : '';
  return {
    title: `${baseUrl}/api/social/image/${post.id}${suffix}`,
    body: post.text,
    // social-post + platform + area:social only (#5536 option B / #6019). Hand-offs are not Operations Issues.
    labels: [POST_LABEL, platformLabel(platform), 'area:social'],
  };
}

export const reelLabel = (platform) => `social:${platform}-reel`;

/** A Thursday reel's hand-off Issue (#5606): title = the video address, body = the caption. */
export function buildReelIssue(reel, platform, baseUrl) {
  return {
    title: reelVideoUrl(baseUrl, reel),
    body: reel.caption,
    // Same label set as photo hand-offs (#5536 option B / #6019); platform Zap trigger uses reelLabel only.
    labels: [POST_LABEL, reelLabel(platform), 'area:social'],
  };
}

/** The repository and token a platform's hand-off Issues use. */
export function handoffTarget(env, platform) {
  const dedicated = String(env[`SOCIAL_HANDOFF_REPO_${platform.toUpperCase()}`] ?? '').trim();
  if (dedicated) return { repo: dedicated, token: String(env.SOCIAL_HANDOFF_TOKEN ?? '').trim(), dedicated: true };
  return { repo: String(env.GITHUB_REPOSITORY ?? '').trim(), token: String(env.GITHUB_TOKEN ?? '').trim(), dedicated: false };
}

async function gh(fetchImpl, token, repo, path, init = {}) {
  const res = await fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function ledgerRead(fetchImpl, baseUrl, token, postId) {
  const res = await fetchImpl(`${baseUrl}/api/social/ledger?post_id=${encodeURIComponent(postId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

export async function run(env = process.env, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const queue = deps.queue ?? JSON.parse(readFileSync(DEFAULT_QUEUE, 'utf8'));
  const calendar = deps.calendar ?? JSON.parse(readFileSync(DEFAULT_CALENDAR, 'utf8'));
  const problems = [...validateQueue(queue), ...validateMessaging(queue, calendar)];
  if (problems.length > 0) throw new Error(`queue is invalid: ${problems.join('; ')}`);

  const apply = String(env.APPLY ?? 'false').toLowerCase() === 'true';
  const now = env.NOW ? Date.parse(env.NOW) : Date.now();
  const baseUrl = String(env.BASE_URL ?? LIVE_BASE_URL).replace(/\/$/, '');
  const ledgerToken = String(env.SCHEDULED_CONTENT_BRIDGE_TOKEN ?? '').trim();
  if (!ledgerToken) throw new Error('SCHEDULED_CONTENT_BRIDGE_TOKEN is required (ledger)');
  if (apply) {
    for (const platform of ZAP_PLATFORMS) {
      const target = handoffTarget(env, platform);
      if (!target.token || !target.repo) {
        throw new Error(target.dedicated ? 'SOCIAL_HANDOFF_TOKEN is required for dedicated hand-off repositories' : 'GITHUB_TOKEN and GITHUB_REPOSITORY are required to apply');
      }
    }
  }

  const report = { mode: apply ? 'apply' : 'dry-run', considered: [], dispatched: [], skipped: [], failed: [], reels: [] };
  const candidates = selectDispatchPosts(queue, now);
  report.considered = candidates.map((p) => p.id);

  // Thursday reels (#5606): a ready reel (approved, due, its MP4 streams) is handed to the platform's video Zap.
  // A reel that replaces the photo takes that platform's photo Issue's place; no MP4, or a platform the reel does not
  // list, keeps the photo Issue (never neither). The photo is also kept when the photo was already handed off.
  const reelQueue = loadReelQueue(deps);
  const replaced = new Set(); // `${post id}|${platform}`
  const openIssue = async (platform, issue) => {
    const { repo, token: ghToken } = handoffTarget(env, platform);
    const found = await gh(fetchImpl, ghToken, repo, `/issues?state=all&per_page=100&labels=${POST_LABEL},${issue.labels[1]}`);
    if (found.status !== 200) throw new Error(`issue search failed (${found.status})`);
    let existing = (found.body ?? []).find((i) => i.title === issue.title);
    if (!existing) {
      const created = await gh(fetchImpl, ghToken, repo, '/issues', { method: 'POST', body: JSON.stringify(issue) });
      if (created.status !== 201) throw new Error(`issue create failed (${created.status})`);
      existing = created.body;
    }
    return existing;
  };
  for (const platform of ZAP_PLATFORMS) {
    const ready = await selectReadyReels({ reelQueue, queue, now, platform, fetchImpl, baseUrl });
    for (const reel of ready) {
      report.reels.push({ id: reel.id, platform });
      const photos = photoPostsFor(queue, reel, platform);
      const suppress = () => {
        if (reel.photo_post === 'replace') for (const p of photos) replaced.add(`${p.id}|${platform}`);
      };
      const ledger = await ledgerRead(fetchImpl, baseUrl, ledgerToken, reel.id);
      if (ledger.status !== 200) {
        report.failed.push({ id: reel.id, platform, step: 'ledger-read', status: ledger.status });
        continue;
      }
      const reelDone = (ledger.body.rows ?? []).some((r) => r.platform === platform && (r.status === 'posted' || r.status === 'handed_off'));
      if (reelDone) {
        report.skipped.push({ id: reel.id, platform, reason: 'already handed off' });
        suppress();
        continue;
      }
      if (reel.photo_post === 'replace') {
        const sent = await photoAlreadySent(fetchImpl, baseUrl, ledgerToken, photos, platform);
        if (sent === null) {
          report.failed.push({ id: reel.id, platform, step: 'ledger-read' });
          continue;
        }
        if (sent) {
          report.skipped.push({ id: reel.id, platform, reason: 'photo already handed off' });
          continue;
        }
      }
      const issue = buildReelIssue(reel, platform, baseUrl);
      if (!apply) {
        report.skipped.push({ id: reel.id, platform, reason: 'dry run', would_open: issue, in_repo: handoffTarget(env, platform).repo || null });
        suppress();
        continue;
      }
      try {
        const existing = await openIssue(platform, issue);
        const recorded = await recordLedger(fetchImpl, baseUrl, ledgerToken, {
          post_id: reel.id,
          platform,
          status: 'handed_off',
          platform_post_id: `issue#${existing.number}`,
        });
        if (![200, 201, 409].includes(recorded.status)) {
          report.failed.push({ id: reel.id, platform, step: 'ledger-write', status: recorded.status, issue: existing.number });
        } else {
          report.dispatched.push({ id: reel.id, platform, issue: existing.number, kind: 'video' });
        }
        suppress();
      } catch (error) {
        const message = String(error?.message ?? error).slice(0, 400);
        await recordLedger(fetchImpl, baseUrl, ledgerToken, { post_id: reel.id, platform, status: 'failed', error: message });
        report.failed.push({ id: reel.id, platform, step: 'github', error: message });
      }
    }
  }

  for (const post of candidates) {
    const ledger = await ledgerRead(fetchImpl, baseUrl, ledgerToken, post.id);
    if (ledger.status !== 200) {
      report.failed.push({ id: post.id, step: 'ledger-read', status: ledger.status });
      continue;
    }
    const done = new Set((ledger.body.rows ?? []).filter((r) => r.status === 'posted' || r.status === 'handed_off').map((r) => r.platform));
    for (const platform of ZAP_PLATFORMS.filter((pl) => post.platforms.includes(pl))) {
      if (done.has(platform)) {
        report.skipped.push({ id: post.id, platform, reason: 'already handed off' });
        continue;
      }
      if (replaced.has(`${post.id}|${platform}`)) {
        report.skipped.push({ id: post.id, platform, reason: 'replaced by the reel' });
        continue;
      }
      const issue = buildIssue(post, platform, baseUrl);
      const { repo, token: ghToken } = handoffTarget(env, platform);
      if (!apply) {
        report.skipped.push({ id: post.id, platform, reason: 'dry run', would_open: issue, in_repo: repo || null });
        continue;
      }
      try {
        const found = await gh(
          fetchImpl,
          ghToken,
          repo,
          `/issues?state=all&per_page=100&labels=${POST_LABEL},${platformLabel(platform)}`,
        );
        if (found.status !== 200) throw new Error(`issue search failed (${found.status})`);
        let existing = (found.body ?? []).find((i) => i.title === issue.title);
        if (!existing) {
          const created = await gh(fetchImpl, ghToken, repo, '/issues', { method: 'POST', body: JSON.stringify(issue) });
          if (created.status !== 201) throw new Error(`issue create failed (${created.status})`);
          existing = created.body;
        }
        const recorded = await recordLedger(fetchImpl, baseUrl, ledgerToken, {
          post_id: post.id,
          platform,
          status: 'handed_off',
          platform_post_id: `issue#${existing.number}`,
        });
        if (![200, 201, 409].includes(recorded.status)) {
          report.failed.push({ id: post.id, platform, step: 'ledger-write', status: recorded.status, issue: existing.number });
        } else {
          report.dispatched.push({ id: post.id, platform, issue: existing.number });
        }
      } catch (error) {
        const message = String(error?.message ?? error).slice(0, 400);
        await recordLedger(fetchImpl, baseUrl, ledgerToken, { post_id: post.id, platform, status: 'failed', error: message });
        report.failed.push({ id: post.id, platform, step: 'github', error: message });
      }
    }
  }

  // Tidy: close hand-off Issues older than 3 days so each repository stays readable.
  if (apply) {
    const seen = new Set();
    for (const platform of ZAP_PLATFORMS) {
      const { repo, token: ghToken } = handoffTarget(env, platform);
      if (seen.has(repo)) continue;
      seen.add(repo);
      const open = await gh(fetchImpl, ghToken, repo, `/issues?state=open&per_page=100&labels=${POST_LABEL}`);
      for (const i of open.status === 200 ? open.body : []) {
        if (now - Date.parse(i.created_at) > 3 * 86_400_000) {
          await gh(fetchImpl, ghToken, repo, `/issues/${i.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) });
        }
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
      console.error(`ERROR: ${String(error?.message ?? error)}`);
      process.exit(1);
    });
}
