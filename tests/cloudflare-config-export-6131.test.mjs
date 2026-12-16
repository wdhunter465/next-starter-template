import { describe, expect, it } from 'vitest';
import {
  bindingNames,
  isApplyConfirm,
  requireExportEnv,
  requireUploadEnv,
  secretsInventory,
  sha256Hex,
  stripSecretValues,
} from '../scripts/ops/cloudflare-config-export-6131.mjs';

describe('requireExportEnv', () => {
  it('lists missing Cloudflare credential names', () => {
    expect(requireExportEnv({})).toEqual(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']);
  });
});

describe('requireUploadEnv', () => {
  it('lists missing R2 credential names', () => {
    expect(requireUploadEnv({})).toEqual([
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_BUCKET_NAME',
      'CLOUDFLARE_ACCOUNT_ID',
    ]);
  });
});

describe('isApplyConfirm', () => {
  it('is a dry run unless EXPORT_APPLY is exactly confirm', () => {
    expect(isApplyConfirm({})).toBe(false);
    expect(isApplyConfirm({ EXPORT_APPLY: 'confirm' })).toBe(true);
  });
});

describe('stripSecretValues', () => {
  it('redacts string secret values and Pages env var values', () => {
    expect(
      stripSecretValues({
        token: 'should-not-keep',
        deployment_configs: {
          production: {
            env_vars: {
              B2_APP_KEY: { type: 'secret_text', value: 'nope' },
              NEXT_PUBLIC_SITE_URL: { type: 'plain_text', value: 'https://example.invalid' },
            },
          },
        },
      }),
    ).toEqual({
      token: { present: true, redacted: true },
      deployment_configs: {
        production: {
          env_vars: {
            B2_APP_KEY: { type: 'secret_text', present: true },
            NEXT_PUBLIC_SITE_URL: { type: 'plain_text', present: true },
          },
        },
      },
    });
  });
});

describe('bindingNames', () => {
  it('collects binding and env names without values', () => {
    expect(
      bindingNames({
        deployment_configs: {
          production: {
            d1_databases: { DB: { id: 'x' } },
            env_vars: { B2_BUCKET: { type: 'plain_text', value: 'secretish' } },
          },
          preview: { d1_databases: { DB: { id: 'y' } } },
        },
      }),
    ).toEqual({ production: ['B2_BUCKET', 'DB'], preview: ['DB'] });
  });
});

describe('secretsInventory', () => {
  it('records name, holder, and recovery source', () => {
    const rows = secretsInventory({
      githubSecretNames: ['CLOUDFLARE_API_TOKEN'],
      pagesSecretNames: ['B2_APP_KEY'],
      pagesBindingNames: ['DB', 'B2_APP_KEY'],
    });
    expect(rows.map((row) => row.name)).toEqual(['B2_APP_KEY', 'CLOUDFLARE_API_TOKEN', 'DB']);
    expect(rows.every((row) => row.recoverySource && !('value' in row))).toBe(true);
  });
});

describe('sha256Hex', () => {
  it('hashes a known buffer', () => {
    expect(sha256Hex(Buffer.from('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
