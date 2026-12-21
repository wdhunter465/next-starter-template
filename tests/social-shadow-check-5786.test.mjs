import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  GROUP_AGREE_DENY,
  GROUP_AGREE_PERMIT,
  GROUP_LEGACY_PERMITS_MASTER_DENIES,
  SURFACE,
  buildSocialShadowReport,
  classifyComparison,
  logShadowDisagreements,
  runCli,
} from '../scripts/ops/social-shadow-check-5786.mjs';

const NOW = '2026-12-21T12:00:00.000Z';
const ON = { USE_DECISION_SHADOW: 'on' };
const OFF = { USE_DECISION_SHADOW: 'off' };
const FOOTER = 'Explore his story with the Lou Gehrig Fan Club. Find us at lougehrigfanclub.com.';

function migrate() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

function insertPhoto(db, extra = {}) {
  db.prepare(
    `INSERT INTO photos (url, rights_hold, rights_hold_reason, reviewed_by, rights_status, title, is_memorabilia)
     VALUES (?, 0, NULL, NULL, ?, ?, 0)`,
  ).run(extra.url ?? `https://example.test/${Math.random()}.jpg`, extra.rights_status ?? 'unreviewed', extra.title ?? 'Photo');
  return db.prepare('SELECT id FROM photos ORDER BY id DESC LIMIT 1').get().id;
}

function insertContentItem(db, candidateId, extra = {}) {
  db.prepare(
    `INSERT INTO content_items (
      candidate_id, input_stream, title, source_url, source_name, source_domain, source_type,
      content_type, summary, rights_status, source_trust_status, relevance_status, review_status,
      publication_status, privacy_flag, privacy_review_status, review_priority, content_inventory_id
    ) VALUES (
      ?, 'public_research', ?, ?, 'Example', 'example.test', 'archive',
      'article', 'summary', 'unknown', 'pending', 'pending', 'pending_review',
      'not_ready', 'none', 'not_applicable', 'normal', ?
    )`,
  ).run(candidateId, extra.title ?? candidateId, `https://example.test/${candidateId}`, extra.inventoryId ?? null);
  return db.prepare('SELECT id FROM content_items WHERE candidate_id = ?').get(candidateId).id;
}

function insertStory(db, { tag, title }) {
  db.prepare(
    `INSERT INTO content_inventory (tag, title, text, credit_line, source_name, status, canonical)
     VALUES (?, ?, 'body', 'LGFC', 'SABR', 'published', 1)`,
  ).run(tag, title);
  return db.prepare('SELECT id FROM content_inventory WHERE tag = ?').get(tag).id;
}

function setPhotoDecision(db, photoId, fields) {
  db.prepare('DELETE FROM content_use_decision WHERE photo_id = ?').run(photoId);
  db.prepare(
    `INSERT INTO content_use_decision (
      photo_id, written_permission, interim_status, approved_use, permitted_website, permitted_social
    ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    photoId,
    fields.written,
    fields.interim,
    fields.approvedUse ?? 'ALL',
    fields.website ?? 1,
    fields.social ?? 1,
  );
}

function setItemDecision(db, itemId, fields) {
  db.prepare('DELETE FROM content_use_decision WHERE content_item_id = ?').run(itemId);
  db.prepare(
    `INSERT INTO content_use_decision (
      content_item_id, written_permission, interim_status, approved_use, permitted_website, permitted_social
    ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    itemId,
    fields.written,
    fields.interim,
    fields.approvedUse ?? 'ALL',
    fields.website ?? 1,
    fields.social ?? 1,
  );
}

function queueFixture(posts) {
  return {
    footer_required: FOOTER,
    social_excluded_source_terms: ['Luckiest Man', 'Jonathan Eig'],
    posts,
  };
}

function post(over = {}) {
  return {
    id: 'p1',
    publish_at: '2026-12-21T10:00:00-05:00',
    topic: 'Lou Gehrig day',
    text: `A Gehrig fact.\n\n${FOOTER}`,
    photo_id: 1,
    alt_text: 'A photo',
    platforms: ['x'],
    sources: 'SABR',
    status: 'approved',
    ...over,
  };
}

function logRows(db) {
  return db
    .prepare(
      'SELECT surface, asset_kind, asset_id, channel, legacy_answer, master_answer, master_reason FROM use_decision_shadow_log ORDER BY id',
    )
    .all();
}

function sha(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe('social shadow check (#6209 / #5786)', () => {
  it('classifies agree-permit, agree-deny, and both disagreement groups', () => {
    expect(classifyComparison('permit', 'permit')).toBe(GROUP_AGREE_PERMIT);
    expect(classifyComparison('deny', 'deny')).toBe(GROUP_AGREE_DENY);
    expect(classifyComparison('deny', 'pending')).toBe(GROUP_AGREE_DENY);
    expect(classifyComparison('permit', 'deny')).toBe(GROUP_LEGACY_PERMITS_MASTER_DENIES);
    expect(classifyComparison('permit', 'pending')).toBe(GROUP_LEGACY_PERMITS_MASTER_DENIES);
  });

  it('reports an Eig-attributed row as agree-deny', async () => {
    const db = migrate();
    const photoId = insertPhoto(db);
    setPhotoDecision(db, photoId, {
      written: 'granted',
      interim: 'granted',
      approvedUse: 'Website Only',
      website: 1,
      social: 0,
    });
    const report = await buildSocialShadowReport(db, {
      nowIso: NOW,
      queue: queueFixture([
        post({
          photo_id: photoId,
          sources: 'Jonathan Eig, Luckiest Man',
        }),
      ]),
      schedule: { rows: [] },
    });
    expect(report.comparisons).toHaveLength(1);
    expect(report.comparisons[0]).toMatchObject({
      source: 'queue',
      asset_kind: 'photo',
      asset_id: photoId,
      channel: 'social',
      legacy: 'deny',
      master: 'deny',
      group: GROUP_AGREE_DENY,
      disagreement: false,
    });
    expect(report.counts[GROUP_AGREE_DENY]).toBe(1);
    db.close();
  });

  it('reports a row the interim guard passes and the master denies as a disagreement', async () => {
    const db = migrate();
    const photoId = insertPhoto(db);
    setPhotoDecision(db, photoId, { written: 'denied', interim: 'denied' });
    const report = await buildSocialShadowReport(db, {
      nowIso: NOW,
      queue: queueFixture([post({ photo_id: photoId, sources: 'SABR' })]),
      schedule: { rows: [] },
    });
    expect(report.disagreements).toHaveLength(1);
    expect(report.disagreements[0]).toMatchObject({
      legacy: 'permit',
      master: 'deny',
      group: GROUP_LEGACY_PERMITS_MASTER_DENIES,
      disagreement: true,
    });
    db.close();
  });

  it('reports a scheduled row whose asset has no decision row', async () => {
    const db = migrate();
    const photoId = insertPhoto(db);
    db.prepare('DELETE FROM content_use_decision WHERE photo_id = ?').run(photoId);
    const report = await buildSocialShadowReport(db, {
      nowIso: NOW,
      queue: queueFixture([]),
      schedule: {
        rows: [
          {
            date: '2027-04-05',
            platform: 'facebook',
            content_source_id: `b2:photo:${photoId}`,
            content_title: 'Cleared photo',
            status: 'draft',
          },
        ],
      },
    });
    expect(report.missing_decision_rows).toEqual([
      {
        source: 'schedule',
        row_id: `b2:photo:${photoId}`,
        asset_kind: 'photo',
        asset_id: photoId,
        reason: 'no_decision_row',
      },
    ]);
    expect(report.comparisons[0]).toMatchObject({
      legacy: 'permit',
      master: 'pending',
      reason: 'no_decision_row',
    });
    db.close();
  });

  it('compares a scheduled story row through the linked content item', async () => {
    const db = migrate();
    const storyId = insertStory(db, { tag: 'born-in-new-york-june-19-1903', title: 'Born in New York, June 19, 1903' });
    const itemId = insertContentItem(db, 'story-born', {
      title: 'Born in New York, June 19, 1903',
      inventoryId: storyId,
    });
    setItemDecision(db, itemId, { written: 'granted', interim: 'granted' });
    const report = await buildSocialShadowReport(db, {
      nowIso: NOW,
      queue: queueFixture([]),
      schedule: {
        rows: [
          {
            date: '2027-04-01',
            platform: 'facebook',
            content_source_id: 'd1:story:born-in-new-york-june-19-1903',
            content_title: 'Born in New York, June 19, 1903',
            status: 'draft',
          },
        ],
      },
    });
    expect(report.comparisons).toHaveLength(1);
    expect(report.comparisons[0]).toMatchObject({
      asset_kind: 'content_item',
      asset_id: itemId,
      legacy: 'permit',
      master: 'permit',
      group: GROUP_AGREE_PERMIT,
    });
    db.close();
  });

  it('does not change queue files and writes the shadow log only when the switch is on', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lgfc-6209-'));
    const queuePath = join(dir, 'queue.json');
    const schedulePath = join(dir, 'schedule.json');
    const dbPath = join(dir, 'local.sqlite');
    const disk = new DatabaseSync(dbPath);
    disk.exec('PRAGMA foreign_keys = OFF');
    for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
      disk.exec(readFileSync(`migrations/${f}`, 'utf8'));
    }
    const photoId = insertPhoto(disk);
    setPhotoDecision(disk, photoId, { written: 'denied', interim: 'denied' });
    disk.close();
    writeFileSync(queuePath, JSON.stringify(queueFixture([post({ photo_id: photoId })])));
    writeFileSync(schedulePath, JSON.stringify({ rows: [] }));

    const queueHash = sha(queuePath);
    const scheduleHash = sha(schedulePath);
    const logs = [];
    const io = { log(msg) { logs.push(msg); }, error(msg) { logs.push(msg); } };

    expect(await runCli(['--db', dbPath, '--queue', queuePath, '--schedule', schedulePath, '--now', NOW], io, OFF)).toBe(0);
    expect(sha(queuePath)).toBe(queueHash);
    expect(sha(schedulePath)).toBe(scheduleHash);
    const afterOff = new DatabaseSync(dbPath);
    expect(logRows(afterOff)).toEqual([]);
    afterOff.close();

    logs.length = 0;
    expect(await runCli(['--db', dbPath, '--queue', queuePath, '--schedule', schedulePath, '--now', NOW], io, ON)).toBe(0);
    expect(sha(queuePath)).toBe(queueHash);
    const afterOn = new DatabaseSync(dbPath);
    expect(logRows(afterOn)).toEqual([
      {
        surface: SURFACE,
        asset_kind: 'photo',
        asset_id: photoId,
        channel: 'social',
        legacy_answer: 'permit',
        master_answer: 'deny',
        master_reason: 'deny',
      },
    ]);
    afterOn.close();
  }, 20000);

  it('does not write the log for an agreement even when the switch is on', async () => {
    const db = migrate();
    const photoId = insertPhoto(db);
    setPhotoDecision(db, photoId, {
      written: 'granted',
      interim: 'granted',
      approvedUse: 'Website Only',
      website: 1,
      social: 0,
    });
    const report = await buildSocialShadowReport(db, {
      nowIso: NOW,
      queue: queueFixture([post({ photo_id: photoId, sources: 'Jonathan Eig' })]),
      schedule: { rows: [] },
    });
    const result = await logShadowDisagreements(db, report, ON);
    expect(result.wrote).toBe(false);
    expect(logRows(db)).toEqual([]);
    db.close();
  });

  it('refuses --apply and does not open Production', async () => {
    const errors = [];
    const io = { log() {}, error(msg) { errors.push(msg); } };
    expect(await runCli(['--apply', '--db', ':memory:'], io, OFF)).toBe(2);
    expect(errors.join(' ')).toMatch(/read-only/);
    errors.length = 0;
    expect(await runCli(['--target', 'production', '--db', ':memory:'], io, OFF)).toBe(2);
    expect(errors.join(' ')).toMatch(/Production/);
  });
});
