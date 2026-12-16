import { describe, expect, it } from 'vitest';
import {
  isExpiredBackupKey,
  parseBackupTimestamp,
  parseContinuationToken,
  requireRetentionEnv,
  selectExpiredKeys,
  timestampFromBackupKey,
} from '../scripts/ops/d1-backup-retention-6129.mjs';

describe('requireRetentionEnv', () => {
  it('lists every missing credential name', () => {
    expect(requireRetentionEnv({})).toEqual([
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_BUCKET_NAME',
      'CLOUDFLARE_ACCOUNT_ID',
    ]);
  });
});

describe('timestampFromBackupKey', () => {
  it('reads the colon-stripped stamp from an export object key', () => {
    expect(timestampFromBackupKey('d1-backups/lgfc_lite/2026-08-11T00-00-00-000Z/backup.sql')).toBe(
      '2026-08-11T00-00-00-000Z',
    );
  });
});

describe('parseBackupTimestamp', () => {
  it('parses the export stamp into a Date', () => {
    expect(parseBackupTimestamp('2026-08-11T00-00-00-000Z')?.toISOString()).toBe('2026-08-11T00:00:00.000Z');
  });
});

describe('selectExpiredKeys', () => {
  const now = new Date('2026-12-16T21:00:00.000Z');

  it('keeps backups newer than 30 days and selects older ones', () => {
    const keys = [
      'd1-backups/lgfc_lite/2026-12-10T09-00-00-000Z/backup.sql',
      'd1-backups/lgfc_lite/2026-11-01T09-00-00-000Z/backup.sql',
      'd1-backups/lgfc_lite/2026-11-01T09-00-00-000Z/backup.sql.sha256',
      'other/prefix/file.txt',
    ];
    expect(selectExpiredKeys(keys, now, 30)).toEqual([
      'd1-backups/lgfc_lite/2026-11-01T09-00-00-000Z/backup.sql',
      'd1-backups/lgfc_lite/2026-11-01T09-00-00-000Z/backup.sql.sha256',
    ]);
  });

  it('does not treat an unparseable key as expired', () => {
    expect(isExpiredBackupKey('d1-backups/lgfc_lite/not-a-stamp/backup.sql', now, 30)).toBe(false);
  });
});

describe('parseContinuationToken', () => {
  it('returns the next page token when present', () => {
    expect(parseContinuationToken('<NextContinuationToken>abc</NextContinuationToken>')).toBe('abc');
    expect(parseContinuationToken('<IsTruncated>false</IsTruncated>')).toBe('');
  });
});
