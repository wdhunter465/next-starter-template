import { describe, expect, it } from 'vitest';
import { buildLoggingConfig, planApply, run, summarizeAuth } from '../scripts/ops/b2-access-logs-setup.mjs';

const full = summarizeAuth({ allowed: { capabilities: ['listBuckets', 'writeBuckets', 'readBucketLogging', 'writeBucketLogging', 'listFiles', 'readFiles'], bucketName: null } });

describe('summarizeAuth', () => {
  it('reports capabilities and what is missing, never tokens', () => {
    const s = summarizeAuth({ authorizationToken: 'SECRET', accountId: 'ACCT', allowed: { capabilities: ['listFiles'], bucketName: 'photos' } });
    expect(JSON.stringify(s)).not.toMatch(/SECRET|ACCT/);
    expect(s.restrictedToBucket).toBe('photos');
    expect(s.missing).toContain('writeBuckets');
  });
});

describe('planApply', () => {
  const base = { sourceBucket: 'src', logBucket: 'logs', logging: null, summary: full };
  it('plans create and enable when neither exists', () => {
    const p = planApply({ ...base, buckets: ['src'] });
    expect(p.canApply).toBe(true);
    expect(p.steps).toHaveLength(2);
  });
  it('refuses a log bucket equal to the source', () => {
    expect(planApply({ ...base, logBucket: 'src', buckets: ['src'] }).canApply).toBe(false);
  });
  it('blocks when the key is restricted to one bucket', () => {
    const summary = summarizeAuth({ allowed: { capabilities: ['listBuckets', 'writeBucketLogging'], bucketName: 'src' } });
    const p = planApply({ ...base, summary, buckets: ['src'] });
    expect(p.canApply).toBe(false);
    expect(p.problems.join(' ')).toMatch(/restricted/);
  });
  it('is a no-op when logging already points at the log bucket', () => {
    const logging = buildLoggingConfig('logs');
    const p = planApply({ ...base, buckets: ['src', 'logs'], logging });
    expect(p.canApply).toBe(true);
    expect(p.steps[0]).toMatch(/nothing to do/);
  });
});

describe('run', () => {
  const env = { B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com', B2_BUCKET: 'src', B2_KEY_ID: 'k', B2_APP_KEY: 's', B2_LOG_BUCKET: 'logs' };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ allowed: { capabilities: ['listBuckets', 'writeBuckets', 'writeBucketLogging'] } }) });
  it('probe makes no changes', async () => {
    const calls = [];
    const runAwsImpl = (args) => {
      calls.push(args[1]);
      if (args[1] === 'list-buckets') return { ok: true, stdout: JSON.stringify({ Buckets: [{ Name: 'src' }] }), stderr: '' };
      return { ok: true, stdout: '{}', stderr: '' };
    };
    const r = await run(env, { runAwsImpl, fetchImpl });
    expect(calls).toEqual(['list-buckets', 'get-bucket-logging']);
    expect(r.report).toContain('dry run, nothing changed');
  });
  it('apply creates the bucket then enables logging', async () => {
    const calls = [];
    const runAwsImpl = (args) => {
      calls.push(args[1]);
      if (args[1] === 'list-buckets') return { ok: true, stdout: JSON.stringify({ Buckets: [{ Name: 'src' }] }), stderr: '' };
      return { ok: true, stdout: '{}', stderr: '' };
    };
    const r = await run(env, { apply: true, runAwsImpl, fetchImpl });
    expect(calls).toEqual(['list-buckets', 'get-bucket-logging', 'create-bucket', 'put-bucket-logging']);
    expect(r.ok).toBe(true);
  });
});
