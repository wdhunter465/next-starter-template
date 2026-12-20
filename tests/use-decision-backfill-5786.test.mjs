import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  applyPlan,
  classifyContentItem,
  classifyPhoto,
  planBackfill,
} from '../scripts/migrations/use-decision-backfill-5786.mjs';

function migrate() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

function insertContentItem(db, candidateId, extra = {}) {
  db.prepare(
    `INSERT INTO content_items (
      candidate_id, input_stream, title, source_url, source_name, source_domain, source_type,
      content_type, summary, rights_status, source_trust_status, relevance_status, review_status,
      publication_status, privacy_flag, privacy_review_status, review_priority, source_owner
    ) VALUES (?, 'admin_seed', ?, 'https://example.test/x', 'Example', 'example.test', 'other',
      'story', 'summary', ?, 'trusted', 'relevant', 'approved_internal_reference',
      'not_ready', ?, 'not_applicable', 'normal', ?)`,
  ).run(
    candidateId,
    candidateId,
    extra.rights_status ?? 'unknown',
    extra.privacy_flag ?? 'none',
    extra.source_owner ?? null,
  );
  const id = db.prepare('SELECT id FROM content_items WHERE candidate_id = ?').get(candidateId).id;
  db.prepare('DELETE FROM content_use_decision WHERE content_item_id = ?').run(id);
  if (extra.curator_decision) {
    db.prepare('UPDATE content_items SET curator_decision = ? WHERE id = ?').run(extra.curator_decision, id);
  }
  if (extra.lifecycle_state) {
    db.prepare('UPDATE content_items SET lifecycle_state = ? WHERE id = ?').run(extra.lifecycle_state, id);
  }
  return id;
}

function insertPhoto(db, extra = {}) {
  db.prepare("INSERT INTO photos (url, rights_hold, rights_hold_reason, reviewed_by) VALUES (?, ?, ?, ?)").run(
    extra.url ?? `https://example.test/${Math.random()}.jpg`,
    extra.rights_hold ?? 0,
    extra.rights_hold_reason ?? null,
    extra.reviewed_by ?? null,
  );
  const id = db.prepare('SELECT id FROM photos ORDER BY id DESC LIMIT 1').get().id;
  db.prepare('DELETE FROM content_use_decision WHERE photo_id = ?').run(id);
  return id;
}

function decisionForItem(db, id) {
  return db.prepare('SELECT * FROM content_use_decision WHERE content_item_id = ?').get(id);
}

describe('use-decision backfill (#6199 / #5786)', () => {
  it('classifies the default existing record as pending/granted permit', () => {
    expect(classifyContentItem({ rights_status: 'unknown', privacy_flag: 'none' }).group).toBe('permit');
  });

  it('rule: recorded denial and minors carry over as denied', () => {
    expect(classifyContentItem({ privacy_flag: 'minors' }).identifies_minor).toBe(1);
    expect(classifyContentItem({ rights_status: 'copyright_restricted' }).group).toBe('denied');
    expect(
      classifyContentItem({ rights_status: 'unknown' }, { evidence: [{ usage_decision: 'deny', has_conditions: 0 }] }).group,
    ).toBe('denied');
  });

  it('rule: Eig content is website-only', () => {
    const d = classifyContentItem({ source_owner: 'Jonathan Eig', rights_status: 'unknown', privacy_flag: 'none' });
    expect(d.group).toBe('website-only');
    expect(d.approved_use).toBe('Website Only');
  });

  it('rule: LGFC-owned content is granted/granted with no_permission_needed', () => {
    const d = classifyContentItem({ rights_status: 'lgfc_owned_confirmed', privacy_flag: 'none' });
    expect(d.written_permission).toBe('granted');
    expect(d.interim_status).toBe('granted');
    expect(d.no_permission_needed).toBe(1);
  });

  it('photos on rights_hold backfill as denied', () => {
    expect(classifyPhoto({ rights_hold: 1 }).group).toBe('denied');
  });

  it('inserts missing rows, never overwrites, and a second run inserts nothing', () => {
    const db = migrate();
    const permitId = insertContentItem(db, 'bf-permit');
    const denyId = insertContentItem(db, 'bf-deny', { rights_status: 'blocked' });
    const eigId = insertContentItem(db, 'bf-eig', { source_owner: 'Jonathan Eig' });
    const ownedId = insertContentItem(db, 'bf-owned', { rights_status: 'lgfc_owned_confirmed' });
    const photoId = insertPhoto(db, { rights_hold: 0 });

    const first = planBackfill(db);
    expect(first.counts.permit).toBeGreaterThanOrEqual(2);
    expect(applyPlan(db, first.planned)).toBe(first.planned.length);

    expect(decisionForItem(db, permitId)).toMatchObject({
      written_permission: 'pending',
      interim_status: 'granted',
    });
    expect(decisionForItem(db, denyId).written_permission).toBe('denied');
    expect(decisionForItem(db, eigId).approved_use).toBe('Website Only');
    expect(decisionForItem(db, eigId).permitted_social).toBe(0);
    expect(decisionForItem(db, ownedId)).toMatchObject({
      written_permission: 'granted',
      no_permission_needed: 1,
    });
    expect(db.prepare('SELECT written_permission FROM content_use_decision WHERE photo_id = ?').get(photoId).written_permission).toBe(
      'pending',
    );

    db.prepare("UPDATE content_use_decision SET notes = 'keep-me' WHERE content_item_id = ?").run(permitId);
    const second = planBackfill(db);
    expect(second.planned).toEqual([]);
    expect(applyPlan(db, second.planned)).toBe(0);
    expect(decisionForItem(db, permitId).notes).toBe('keep-me');
    db.close();
  });
});
