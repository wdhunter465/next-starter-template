import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateEvidenceRecord } from '../scripts/ops/social-evidence.mjs';
import {
  PINTEREST_CHANNEL_ID, PIN_LINK, PIN_TITLE, buildPinterestPostArgs, findBoardServiceId, run, selectPinterestPosts,
} from '../scripts/ops/social-post-pinterest.mjs';

const real = JSON.parse(readFileSync('data/social-post-queue.json', 'utf8'));
const T = (s) => Date.parse(s);
const POST_ID = '2026-11-10-daily';
const NOW = '2026-11-10T15:30:00Z';
const BUF = 'b'.repeat(24);
const BOARD = '1041176076293290189';
const env = { SCHEDULED_CONTENT_BRIDGE_TOKEN: 't', BUFFER_API_KEY: 'k' };
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x08, 0xe0, 0x06, 0xee, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); // a JPEG header, 1774 x 2272
const sleep = async () => {};

const channelReply = {
  channel: {
    id: PINTEREST_CHANNEL_ID,
    metadata: { boards: [{ serviceId: '1041176076293604868', name: 'Social' }, { serviceId: BOARD, name: 'lougehrigfanclub' }] },
  },
};

function fakeSite(rowsByPost = {}) {
  const writes = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (String(url).includes('/api/social/image/')) return new Response(bytes, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    if (init.method === 'POST') {
      writes.push(JSON.parse(init.body));
      return json(201, { ok: true });
    }
    return json(200, { ok: true, rows: rowsByPost[u.searchParams.get('post_id')] ?? [] });
  };
  return { fetchImpl, writes };
}

function buffer({ board = channelReply, error } = {}) {
  const calls = [];
  return {
    calls,
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === 'get_channel') return board;
      if (name === 'create_post') {
        if (error) throw new Error(error);
        return { id: BUF };
      }
      return { post: { id: BUF, status: 'sent', sentAt: '2026-11-10T15:04:04.649Z', assets: [{ image: { width: 1774, height: 2272 } }] } };
    },
  };
}

describe('Pinterest posting through Buffer (#5600)', () => {
  it('selects the due approved posts that list Pinterest, after the automation start', () => {
    expect(selectPinterestPosts(real, T('2026-11-09T15:30:00Z'))).toEqual([]);
    expect(selectPinterestPosts(real, T(NOW)).map((p) => p.id)).toEqual([POST_ID]);
  });

  it('finds the board by name, however Buffer wraps the reply, and refuses an unknown board', () => {
    expect(findBoardServiceId(channelReply, 'lougehrigfanclub')).toBe(BOARD);
    expect(findBoardServiceId(channelReply, 'LOUGEHRIGFANCLUB')).toBe(BOARD);
    expect(findBoardServiceId(channelReply.channel, 'Social')).toBe('1041176076293604868');
    expect(findBoardServiceId(channelReply, 'no such board')).toBeNull();
    expect(findBoardServiceId({}, 'lougehrigfanclub')).toBeNull();
  });

  it('builds a send-now Buffer pin with the original photo, alt text, title, destination and board', () => {
    const args = buildPinterestPostArgs(real.posts[1], 'c1', 'https://example.test', BOARD);
    expect(args).toMatchObject({ channelId: 'c1', schedulingType: 'automatic', mode: 'shareNow', text: real.posts[1].text });
    expect(args.assets[0].image.url).toBe('https://example.test/api/social/image/2026-11-10-daily');
    expect(args.assets[0].image.url).not.toContain('?for=');
    expect(args.assets[0].image.metadata.altText).toBe(real.posts[1].alt_text);
    expect(args.metadata).toEqual({ pinterest: { boardServiceId: BOARD, title: PIN_TITLE, url: PIN_LINK } });
  });

  it('dry run sends nothing, writes nothing and never calls Buffer', async () => {
    const { fetchImpl, writes } = fakeSite();
    const client = buffer();
    const report = await run({ ...env, NOW }, { fetch: fetchImpl, client });
    expect(report.mode).toBe('dry-run');
    expect(report.skipped[0]).toMatchObject({ id: POST_ID, reason: 'dry run' });
    expect(report.skipped[0].would_post.metadata.pinterest.title).toBe(PIN_TITLE);
    expect(writes).toEqual([]);
    expect(client.calls).toEqual([]);
  });

  it('looks the board up by name, sends once, writes a pinterest "posted" row, and does not send again', async () => {
    const client = buffer();
    const first = fakeSite();
    const r1 = await run({ ...env, APPLY: 'true', NOW }, { fetch: first.fetchImpl, client });
    expect(r1.failed).toEqual([]);
    expect(r1.posted).toEqual([{ id: POST_ID, platform_post_id: BUF }]);
    expect(first.writes[0]).toMatchObject({ post_id: POST_ID, platform: 'pinterest', status: 'posted', platform_post_id: BUF });
    const names = client.calls.map((c) => c.name);
    expect(names).toEqual(['get_channel', 'create_post']);
    expect(client.calls[1].args.metadata.pinterest.boardServiceId).toBe(BOARD);

    const second = fakeSite({ [POST_ID]: [{ platform: 'pinterest', status: 'posted' }] });
    const r2 = await run({ ...env, APPLY: 'true', NOW: '2026-11-10T15:45:00Z' }, { fetch: second.fetchImpl, client });
    expect(r2.skipped[0].reason).toBe('already posted');
    expect(client.calls).toHaveLength(2);
  });

  it('treats an old Zapier hand-off row (or a pin sent by hand) as done and never sends it again', async () => {
    const client = buffer();
    const site = fakeSite({ [POST_ID]: [{ platform: 'pinterest', status: 'handed_off', platform_post_id: 'issue#5595' }] });
    const report = await run({ ...env, APPLY: 'true', NOW }, { fetch: site.fetchImpl, client });
    expect(report.skipped[0].reason).toContain('already handed off');
    expect(client.calls).toEqual([]);
    expect(site.writes).toEqual([]);
  });

  it('ignores another platform\'s row: an X row does not stop the Pinterest pin', async () => {
    const client = buffer();
    const site = fakeSite({ [POST_ID]: [{ platform: 'x', status: 'posted' }] });
    const report = await run({ ...env, APPLY: 'true', NOW }, { fetch: site.fetchImpl, client });
    expect(report.posted).toHaveLength(1);
  });

  it('records a failed row and reports it when Buffer errors', async () => {
    const site = fakeSite();
    const report = await run({ ...env, APPLY: 'true', NOW }, { fetch: site.fetchImpl, client: buffer({ error: 'buffer down' }) });
    expect(report.failed[0]).toMatchObject({ id: POST_ID, step: 'buffer' });
    expect(site.writes[0]).toMatchObject({ status: 'failed', platform: 'pinterest' });
  });

  it('fails clearly, and sends nothing, when the board is missing from the channel', async () => {
    const client = buffer({ board: { channel: { metadata: { boards: [{ serviceId: '1', name: 'Social' }] } } } });
    const site = fakeSite();
    const report = await run({ ...env, APPLY: 'true', NOW }, { fetch: site.fetchImpl, client });
    expect(report.failed[0].error).toContain('board "lougehrigfanclub" was not found');
    expect(client.calls.map((c) => c.name)).toEqual(['get_channel']);
    expect(site.writes[0]).toMatchObject({ status: 'failed', platform: 'pinterest' });
  });

  it('records a valid pinterest evidence record the same day, with the Buffer id', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audit-pin-'));
    const site = fakeSite();
    const report = await run({ ...env, APPLY: 'true', NOW, AUDIT_DIR: dir }, { fetch: site.fetchImpl, client: buffer(), sleep });
    expect(report.failed).toEqual([]);
    const day = JSON.parse(readFileSync(join(dir, 'data/social-audit/2026/11/2026-11-10.json'), 'utf8'));
    const r = day.records[0];
    expect(validateEvidenceRecord(r)).toEqual([]);
    expect(r).toMatchObject({ post_id: POST_ID, platform: 'pinterest', status: 'confirmed', version: 1 });
    expect(r.platform_record.post_id).toBe(BUF);
    expect(r.photo).toMatchObject({ width: 1774, height: 2272 });
    rmSync(dir, { recursive: true });
  });
});
