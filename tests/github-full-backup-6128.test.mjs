import { describe, expect, it } from 'vitest';
import {
  BACKUP_PREFIX,
  isApplyConfirm,
  issuesWithoutPulls,
  namesOnly,
  objectKey,
  repositoryName,
  requireUploadEnv,
  sha256Hex,
  stripInventoryValues,
} from '../scripts/ops/github-full-backup-6128.mjs';

describe('requireUploadEnv', () => {
  it('lists every missing upload credential name', () => {
    expect(requireUploadEnv({})).toEqual([
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_BUCKET_NAME',
      'CLOUDFLARE_ACCOUNT_ID',
    ]);
  });
});

describe('isApplyConfirm', () => {
  it('is a dry run unless BACKUP_APPLY is exactly confirm', () => {
    expect(isApplyConfirm({})).toBe(false);
    expect(isApplyConfirm({ BACKUP_APPLY: 'yes' })).toBe(false);
    expect(isApplyConfirm({ BACKUP_APPLY: 'confirm' })).toBe(true);
  });
});

describe('namesOnly', () => {
  it('keeps names and drops any other fields', () => {
    expect(
      namesOnly([
        { name: 'R2_BUCKET_NAME', value: 'should-not-keep' },
        { name: 'CLOUDFLARE_ACCOUNT_ID' },
        'PLAIN_NAME',
      ]),
    ).toEqual(['CLOUDFLARE_ACCOUNT_ID', 'PLAIN_NAME', 'R2_BUCKET_NAME']);
  });
});

describe('stripInventoryValues', () => {
  it('removes value-like keys from nested inventory objects', () => {
    expect(
      stripInventoryValues({
        name: 'R2_BUCKET_NAME',
        value: 'nope',
        nested: { encrypted_value: 'nope', created_at: '2026-12-16' },
      }),
    ).toEqual({
      name: 'R2_BUCKET_NAME',
      nested: { created_at: '2026-12-16' },
    });
  });
});

describe('issuesWithoutPulls', () => {
  it('drops issue rows that are actually pull requests', () => {
    expect(
      issuesWithoutPulls([
        { number: 1, title: 'issue' },
        { number: 2, title: 'pr', pull_request: { url: 'https://example.invalid' } },
      ]),
    ).toEqual([{ number: 1, title: 'issue' }]);
  });
});

describe('objectKey', () => {
  it('places files under the github-backups prefix', () => {
    expect(objectKey('2026-12-16T21-00-00-000Z', 'manifest.json')).toBe(
      `${BACKUP_PREFIX}2026-12-16T21-00-00-000Z/manifest.json`,
    );
  });
});

describe('sha256Hex', () => {
  it('hashes a known buffer', () => {
    expect(sha256Hex(Buffer.from('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('repositoryName', () => {
  it('defaults to this repository when GITHUB_REPOSITORY is empty', () => {
    expect(repositoryName({})).toBe('wdhunter465/next-starter-template');
    expect(repositoryName({ GITHUB_REPOSITORY: 'owner/repo' })).toBe('owner/repo');
  });
});
