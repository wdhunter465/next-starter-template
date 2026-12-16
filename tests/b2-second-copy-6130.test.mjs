import { describe, expect, it } from 'vitest';
import {
  DEST_PREFIX,
  compareInventories,
  destObjectKey,
  isApplyConfirm,
  parseLifecyclePresent,
  parseListedObjects,
  parseVersioningStatus,
  requireDestEnv,
  requireSourceEnv,
  sha256Hex,
} from '../scripts/ops/b2-second-copy-6130.mjs';

describe('requireSourceEnv', () => {
  it('lists every missing source credential name', () => {
    expect(requireSourceEnv({})).toEqual(['B2_ENDPOINT', 'B2_BUCKET', 'B2_KEY_ID', 'B2_APP_KEY']);
  });
});

describe('requireDestEnv', () => {
  it('lists every missing destination credential name', () => {
    expect(requireDestEnv({})).toEqual([
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_BUCKET_NAME',
      'CLOUDFLARE_ACCOUNT_ID',
    ]);
  });
});

describe('isApplyConfirm', () => {
  it('is a dry run unless COPY_APPLY is exactly confirm', () => {
    expect(isApplyConfirm({})).toBe(false);
    expect(isApplyConfirm({ COPY_APPLY: 'yes' })).toBe(false);
    expect(isApplyConfirm({ COPY_APPLY: 'confirm' })).toBe(true);
  });
});

describe('parseListedObjects', () => {
  it('reads key, size, etag and lastModified from a list page', () => {
    const xml = `
      <ListBucketResult>
        <Contents>
          <Key>photos/a.jpg</Key>
          <LastModified>2026-12-08T00:00:00.000Z</LastModified>
          <ETag>"abc123"</ETag>
          <Size>12</Size>
        </Contents>
      </ListBucketResult>`;
    expect(parseListedObjects(xml)).toEqual([
      {
        key: 'photos/a.jpg',
        size: 12,
        etag: 'abc123',
        lastModified: '2026-12-08T00:00:00.000Z',
      },
    ]);
  });
});

describe('parseVersioningStatus', () => {
  it('reads Status and treats a missing tag as unset', () => {
    expect(parseVersioningStatus('<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>')).toBe(
      'Enabled',
    );
    expect(parseVersioningStatus('<VersioningConfiguration></VersioningConfiguration>')).toBe('Disabled-or-unset');
  });
});

describe('parseLifecyclePresent', () => {
  it('records 404 as no lifecycle configuration', () => {
    expect(parseLifecyclePresent('', 404).enabled).toBe(false);
    expect(parseLifecyclePresent('<LifecycleConfiguration><Rule><ID>r</ID></Rule></LifecycleConfiguration>', 200)).toEqual({
      enabled: true,
      rules: 1,
      note: 'Lifecycle rules present',
    });
  });
});

describe('compareInventories', () => {
  it('matches equal counts and checksums and reports gaps', () => {
    const source = [
      { key: 'a.jpg', sha256: 'aaa' },
      { key: 'b.jpg', sha256: 'bbb' },
    ];
    expect(compareInventories(source, source).match).toBe(true);
    expect(compareInventories(source, [{ key: 'a.jpg', sha256: 'aaa' }]).missing).toEqual(['b.jpg']);
    expect(compareInventories(source, [{ key: 'a.jpg', sha256: 'zzz' }, { key: 'b.jpg', sha256: 'bbb' }]).checksumMismatch).toEqual([
      'a.jpg',
    ]);
  });
});

describe('destObjectKey', () => {
  it('keeps the source key under the second-copy prefix', () => {
    expect(destObjectKey('2026-12-16T21-00-00-000Z', 'photos/a.jpg')).toBe(
      `${DEST_PREFIX}2026-12-16T21-00-00-000Z/objects/photos/a.jpg`,
    );
  });
});

describe('sha256Hex', () => {
  it('hashes a known buffer', () => {
    expect(sha256Hex(Buffer.from('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
