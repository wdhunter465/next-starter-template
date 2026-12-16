import { describe, expect, it } from 'vitest';
import {
  BACKUP_PREFIX,
  exportIssueCommentsByNumber,
  gitHttpAuthHeader,
  githubApiJson,
  githubRateLimitWaitMs,
  isApplyConfirm,
  isGithubRateLimit,
  issueNumbersForComments,
  issuesWithoutPulls,
  namesOnly,
  objectKey,
  repositoryName,
  requireUploadEnv,
  resetGithubBackupPace,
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

describe('gitHttpAuthHeader', () => {
  it('uses Git HTTP basic x-access-token and never returns a bearer header', () => {
    const header = gitHttpAuthHeader('test-token');
    expect(header.startsWith('AUTHORIZATION: basic ')).toBe(true);
    expect(header.toLowerCase()).not.toContain('bearer');
    const decoded = Buffer.from(header.slice('AUTHORIZATION: basic '.length), 'base64').toString('utf8');
    expect(decoded).toBe('x-access-token:test-token');
  });
});

describe('issue comment export', () => {
  it('collects unique issue and pull numbers', () => {
    expect(issueNumbersForComments([{ number: 2 }, { number: 2 }, { number: 9 }, { title: 'nope' }])).toEqual([2, 9]);
  });

  it('fetches comments per issue number instead of the capped repository list', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(String(url));
      const body = String(url).includes('/issues/7/comments')
        ? [{ id: 1, body: 'seven' }]
        : [{ id: 2, body: 'nine' }];
      return {
        ok: true,
        status: 200,
        headers: { get: () => '' },
        text: async () => JSON.stringify(body),
      };
    };
    const result = await exportIssueCommentsByNumber({
      repo: 'owner/repo',
      token: 'test-token',
      issues: [{ number: 7 }, { number: 9, pull_request: { url: 'https://example.invalid' } }],
      fetchImpl,
    });
    expect(result.ok).toBe(true);
    expect(result.items.map((item) => item.body)).toEqual(['seven', 'nine']);
    expect(calls.some((url) => url.includes('/issues/comments'))).toBe(false);
    expect(calls.some((url) => url.includes('/issues/7/comments'))).toBe(true);
    expect(calls.some((url) => url.includes('/issues/9/comments'))).toBe(true);
  });
});

describe('GitHub rate-limit retry', () => {
  it('detects installation rate-limit responses', () => {
    expect(isGithubRateLimit(403, { message: 'API rate limit exceeded for installation.' })).toBe(true);
    expect(isGithubRateLimit(429, { message: 'slow down' })).toBe(true);
    expect(isGithubRateLimit(403, { message: 'Resource not accessible by integration' })).toBe(false);
  });

  it('honors Retry-After and otherwise waits for the secondary limit', () => {
    expect(githubRateLimitWaitMs({ retryAfter: '12' })).toBe(12000);
    expect(githubRateLimitWaitMs({ remaining: '0', reset: '100', nowMs: 40000 })).toBe(60000);
    expect(githubRateLimitWaitMs({ attempt: 0 })).toBe(60000);
  });

  it('retries a rate-limited GitHub API call and then returns the successful body', async () => {
    resetGithubBackupPace();
    const waits = [];
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) {
        return {
          ok: false,
          status: 403,
          headers: { get: (name) => (name === 'retry-after' ? '1' : '') },
          text: async () => JSON.stringify({ message: 'API rate limit exceeded for installation.' }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => '' },
        text: async () => JSON.stringify({ object: { sha: 'abc123' } }),
      };
    };
    const result = await githubApiJson('/repos/owner/repo/git/ref/heads/main', {
      token: 'test-token',
      fetchImpl,
      sleepImpl: async (ms) => {
        waits.push(ms);
      },
    });
    expect(result.ok).toBe(true);
    expect(result.body.object.sha).toBe('abc123');
    expect(calls).toBe(2);
    expect(waits).toContain(1000);
  });
});
