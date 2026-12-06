import { describe, expect, it, vi } from 'vitest';

import {
  classifyB2Refusal,
  diagnoseB2KeyScope,
  sanitizeB2ErrorMessage,
} from '../functions/_lib/b2-presign';
import { withAdminSession, ADMIN_SESSION_COOKIE } from './helpers/adminSession';

const good = {
  B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
  B2_BUCKET: 'LouGehrigFanClub',
  B2_KEY_ID: 'secret-key-id-value',
  B2_APP_KEY: 'secret-app-key-value',
  SCHEDULED_CONTENT_BRIDGE_TOKEN: 'bridge-token-for-tests',
};

describe('sanitizeB2ErrorMessage / classifyB2Refusal (#5674)', () => {
  it('extracts and sanitizes the XML Message and never keeps a URL or signature', () => {
    const raw = `<?xml version="1.0"?><Error><Code>AccessDenied</Code><Message>Download cap reached for https://s3.example/with?X-Amz-Signature=abcd</Message></Error>`;
    const msg = sanitizeB2ErrorMessage(raw);
    expect(msg).toContain('Download cap reached');
    expect(msg).not.toContain('https://');
    expect(msg).not.toContain('X-Amz-Signature');
    expect(classifyB2Refusal('AccessDenied', msg)).toBe('download_cap');
  });

  it('classifies a plain permission refusal separately from a cap', () => {
    expect(classifyB2Refusal('AccessDenied', 'Access Denied')).toBe('permission');
    expect(classifyB2Refusal('AccessDenied', 'daily download cap exceeded')).toBe('download_cap');
  });
});

describe('diagnoseB2KeyScope (#5674)', () => {
  it('returns capability names and bucket limit only', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          authorizationToken: 'must-not-appear',
          apiUrl: 'https://api000.backblazeb2.com',
          allowed: {
            capabilities: ['readFiles', 'listFiles'],
            bucketName: 'LouGehrigFanClub',
            namePrefix: 'bulk/',
          },
        }),
        { status: 200 },
      ),
    );
    const result = await diagnoseB2KeyScope(good, fetchImpl as unknown as typeof fetch);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.scope.capabilities).toEqual(['readFiles', 'listFiles']);
    expect(result.scope.bucket_name).toBe('LouGehrigFanClub');
    expect(result.scope.name_prefix).toBe('bulk/');
    expect(JSON.stringify(result)).not.toContain('must-not-appear');
    expect(JSON.stringify(result)).not.toContain('secret-app-key-value');
  });
});

describe('/api/admin/b2-signing-check bridge token (#5674)', () => {
  it('returns 401 for a missing or wrong bridge token when Authorization is present', async () => {
    const { onRequestGet } = await import('../functions/api/admin/b2-signing-check');
    const missing = await onRequestGet({
      env: { ...good, DB: withAdminSession({ prepare: () => ({ bind: () => ({ first: async () => null }) }) }) },
      request: new Request('https://www.lougehrigfanclub.com/api/admin/b2-signing-check', {
        headers: { Authorization: 'Bearer ' },
      }),
    });
    // empty bearer is treated as non-bearer → admin path; use a wrong token instead
    const wrong = await onRequestGet({
      env: { ...good, DB: withAdminSession({ prepare: () => ({ bind: () => ({ first: async () => null }) }) }) },
      request: new Request('https://www.lougehrigfanclub.com/api/admin/b2-signing-check', {
        headers: { Authorization: 'Bearer wrong-token' },
      }),
    });
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).not.toContain('secret-app-key-value');
    expect([401, 403]).toContain(missing.status);
  });

  it('accepts the bridge token and never echoes secrets or signed URLs', async () => {
    vi.resetModules();
    vi.doMock('../functions/_lib/b2-presign', async () => {
      const actual = await vi.importActual<typeof import('../functions/_lib/b2-presign')>('../functions/_lib/b2-presign');
      return {
        ...actual,
        signB2Url: async (_env: unknown, value: string) =>
          `${value}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=testhidensig`,
      };
    });
    const { onRequestGet } = await import('../functions/api/admin/b2-signing-check');
    const photoRow = {
      url: 'https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/bulk/sample.jpg',
    };
    const db = withAdminSession({
      prepare: (sql: string) => {
        if (sql.includes('FROM photos')) {
          return {
            first: async () => photoRow,
            bind: () => ({ first: async () => photoRow }),
          };
        }
        return { first: async () => null, bind: () => ({ first: async () => null }) };
      },
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input instanceof Request
              ? input.url
              : String(input);
      if (url.includes('b2_authorize_account')) {
        return new Response(
          JSON.stringify({
            authorizationToken: 'tokensecret',
            allowed: { capabilities: ['readFiles'], bucketName: 'LouGehrigFanClub', namePrefix: '' },
          }),
          { status: 200 },
        );
      }
      return new Response(
        `<?xml version="1.0"?><Error><Code>AccessDenied</Code><Message>Transaction cap exceeded</Message></Error>`,
        { status: 403 },
      );
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const res = await onRequestGet({
        env: { ...good, DB: db },
        request: new Request('https://www.lougehrigfanclub.com/api/admin/b2-signing-check', {
          headers: { Authorization: 'Bearer bridge-token-for-tests' },
        }),
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.auth_via).toBe('bridge_token');
      expect(body.sample.b2_error_code).toBe('AccessDenied');
      expect(body.sample.b2_error_message).toMatch(/cap/i);
      expect(body.sample.b2_refusal_kind).toBe('download_cap');
      expect(body.key_scope.capabilities).toContain('readFiles');
      const text = JSON.stringify(body);
      expect(text).not.toContain('secret-app-key-value');
      expect(text).not.toContain('secret-key-id-value');
      expect(text).not.toContain('tokensecret');
      expect(text).not.toContain('testhidensig');
    } finally {
      globalThis.fetch = originalFetch;
      vi.doUnmock('../functions/_lib/b2-presign');
      vi.resetModules();
    }
  });

  it('still allows an admin session without a bearer token', async () => {
    const { onRequestGet } = await import('../functions/api/admin/b2-signing-check');
    const db = withAdminSession({
      prepare: (sql: string) => {
        if (sql.includes('FROM photos')) {
          return { first: async () => null, bind: () => ({ first: async () => null }) };
        }
        return { first: async () => null, bind: () => ({ first: async () => null }) };
      },
    });
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ allowed: { capabilities: [], bucketName: null, namePrefix: null } }), {
        status: 200,
      }),
    );
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const res = await onRequestGet({
        env: { ...good, DB: db },
        request: new Request('https://www.lougehrigfanclub.com/api/admin/b2-signing-check', {
          headers: { Cookie: ADMIN_SESSION_COOKIE },
        }),
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.auth_via).toBe('admin_session');
      expect(JSON.stringify(body)).not.toContain('secret-app-key-value');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
