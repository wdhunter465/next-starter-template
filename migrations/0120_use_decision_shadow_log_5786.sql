-- 0120_use_decision_shadow_log_5786.sql
-- #6205 / #5786 phase 3.1: disagreement log for the content-use-decision shadow.
-- Only disagreements between the legacy answer and the master resolver are stored.
-- A repeat disagreement increments hit_count on the existing row (keeps D1 writes
-- small); it never adds a row. Written only by functions/_lib/use-decision-shadow.ts,
-- and only while the USE_DECISION_SHADOW runtime setting is "on" (default off).
--
-- Legacy tables, content_use_decision and owner tables are untouched.
--
-- Development first. Production apply needs Product Authority's Go on #6205 via the
-- #5752 D1 Migrations pipeline.
--
-- Rollback: DROP TABLE use_decision_shadow_log; (no other table references it).

CREATE TABLE IF NOT EXISTS use_decision_shadow_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  surface TEXT NOT NULL,
  asset_kind TEXT NOT NULL CHECK (asset_kind IN ('content_item', 'photo', 'story')),
  asset_id INTEGER NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('website', 'social')),
  legacy_answer TEXT NOT NULL CHECK (legacy_answer IN ('permit', 'deny')),
  master_answer TEXT NOT NULL CHECK (master_answer IN ('permit', 'deny', 'pending')),
  master_reason TEXT,
  hit_count INTEGER NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
  first_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (surface, asset_kind, asset_id, channel, legacy_answer, master_answer)
);

CREATE INDEX IF NOT EXISTS idx_use_decision_shadow_log_last_seen
  ON use_decision_shadow_log (last_seen DESC);
