/**
 * Signed, expiring links for objects in the private B2 bucket (#5131).
 *
 * The bucket `LouGehrigFanClub` is private. Stored photo addresses in D1 keep the
 * original `https://s3.<region>.backblazeb2.com/<bucket>/<key>` form; endpoints call
 * `signB2UrlsDeep` on their response body, after their own access check, so every
 * image address that leaves the site is a SigV4 query-signed GET link.
 *
 * Fail-closed on configuration: with missing B2 secrets, or an address that is not in
 * our bucket, the value is returned unchanged. Secrets are never logged or returned.
 */

import { AwsClient } from "./aws4fetch";

export const B2_SIGNED_LINK_SECONDS = 3600;

type B2Env = Record<string, unknown> | undefined | null;

type B2SignConfig = {
  endpoint: string;
  bucket: string;
  region: string;
  keyId: string;
  appKey: string;
  /** Optional legacy public base (PUBLIC_B2_BASE_URL): addresses under it map to the same bucket keys. */
  publicBase: string;
};

/** B2_ENDPOINT as the origin `https://s3.<region>.backblazeb2.com`; tolerates a bare host, http:// and a trailing path. */
function normalizeEndpoint(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed.replace(/^http:\/\//i, "https://") : `https://${trimmed}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return "";
  }
}

function readConfig(env: B2Env): B2SignConfig | null {
  if (!env) return null;
  const endpoint = normalizeEndpoint(String(env.B2_ENDPOINT ?? ""));
  // The bucket is only needed to map PUBLIC_B2_BASE_URL addresses; s3 and friendly addresses carry their own.
  const bucket = String(env.B2_BUCKET ?? "").trim() || "LouGehrigFanClub";
  // Image reading prefers a dedicated read-only application key (B2_READ_KEY_ID / B2_READ_APP_KEY);
  // B2_KEY_ID / B2_APP_KEY remain the fallback. The S3 API needs an application key, not the master key.
  const readKeyId = String(env.B2_READ_KEY_ID ?? "").trim();
  const readAppKey = String(env.B2_READ_APP_KEY ?? "").trim();
  const useRead = readKeyId.length > 0 && readAppKey.length > 0;
  const keyId = useRead ? readKeyId : String(env.B2_KEY_ID ?? "").trim();
  const appKey = useRead ? readAppKey : String(env.B2_APP_KEY ?? "").trim();
  if (!endpoint || !keyId || !appKey) return null;
  const host = new URL(endpoint).hostname;
  const region = host.match(/^s3\.([^.]+)\.backblazeb2\.com$/)?.[1];
  if (!region) return null;
  const rawBase = String(env.PUBLIC_B2_BASE_URL ?? "").trim();
  const publicBase = rawBase ? (rawBase.endsWith("/") ? rawBase : `${rawBase}/`) : "";
  return { endpoint, bucket, region, keyId, appKey, publicBase };
}

/** The S3-endpoint address of the object a stored value points at, or null when it is not ours. */
function toObjectUrl(cfg: B2SignConfig, value: string): string | null {
  // Stored address on our endpoint: https://s3.<region>.backblazeb2.com/<bucket>/<key>
  if (value.startsWith(`${cfg.endpoint}/`) && value.slice(cfg.endpoint.length + 1).includes("/")) return value;
  if (cfg.publicBase && value.startsWith(cfg.publicBase) && value.length > cfg.publicBase.length) {
    const key = value.slice(cfg.publicBase.length).replace(/^\/+/, "");
    return `${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${key}`;
  }
  // Backblaze "friendly" download address: https://f005.backblazeb2.com/file/<bucket>/<key>
  const friendly = value.match(/^https:\/\/f\d+\.backblazeb2\.com\/file\/([^/]+)\/(.+)$/);
  if (friendly) return `${cfg.endpoint}/${friendly[1]}/${friendly[2]}`;
  return null;
}

function makeClient(cfg: B2SignConfig): AwsClient {
  return new AwsClient({
    accessKeyId: cfg.keyId,
    secretAccessKey: cfg.appKey,
    sessionToken: undefined,
    service: "s3",
    region: cfg.region,
    cache: undefined,
    retries: 0,
    initRetryMs: undefined,
  });
}

function isOurObjectUrl(cfg: B2SignConfig, value: string): boolean {
  return toObjectUrl(cfg, value) !== null;
}

/** Signs one stored B2 address. Returns the value unchanged when it cannot or should not be signed. */
export async function signB2Url(
  env: B2Env,
  value: string,
  expiresSeconds: number = B2_SIGNED_LINK_SECONDS,
  client?: AwsClient,
): Promise<string> {
  const cfg = readConfig(env);
  const objectUrl = cfg && typeof value === "string" ? toObjectUrl(cfg, value) : null;
  if (!cfg || !objectUrl) return value;
  try {
    const url = new URL(objectUrl);
    // Re-signing an already signed link would double the signature parameters.
    if (url.searchParams.has("X-Amz-Signature")) return value;
    url.searchParams.set("X-Amz-Expires", String(expiresSeconds));
    const aws =
      client ??
      makeClient(cfg);
    const signed = await aws.sign(url.toString(), { method: "GET", aws: { signQuery: true } });
    return signed.url;
  } catch {
    return value;
  }
}

/**
 * Returns a copy of `value` with every string that is a stored address in our bucket
 * replaced by a signed link. Walks plain objects and arrays; other values pass through.
 */
export async function signB2UrlsDeep<T>(env: B2Env, value: T, expiresSeconds: number = B2_SIGNED_LINK_SECONDS): Promise<T> {
  const cfg = readConfig(env);
  if (!cfg) return value;
  const client = makeClient(cfg);
  const memo = new Map<string, Promise<string>>();

  const visit = async (node: unknown): Promise<unknown> => {
    if (typeof node === "string") {
      if (!isOurObjectUrl(cfg, node)) return node;
      let pending = memo.get(node);
      if (!pending) {
        pending = signB2Url(env, node, expiresSeconds, client);
        memo.set(node, pending);
      }
      return pending;
    }
    if (Array.isArray(node)) return Promise.all(node.map(visit));
    if (node && typeof node === "object" && Object.getPrototypeOf(node) === Object.prototype) {
      const entries = await Promise.all(
        Object.entries(node as Record<string, unknown>).map(async ([k, v]) => [k, await visit(v)] as const),
      );
      return Object.fromEntries(entries);
    }
    return node;
  };

  return (await visit(value)) as T;
}

const ERROR_TEXT_MAX = 200;
const SECRETISH = /(?:AKIA|b2[A-Za-z0-9]{10,}|[A-Za-z0-9+/]{40,}={0,2}|X-Amz-[A-Za-z0-9-]+|https?:\/\/\S+)/g;

/**
 * Pull a short, safe B2 error Message from an S3 XML or JSON body (#5674).
 * Never returns URLs, signature parameters, or long opaque tokens.
 */
export function sanitizeB2ErrorMessage(raw: string | null | undefined, maxLen = ERROR_TEXT_MAX): string | null {
  if (!raw) return null;
  const text = String(raw);
  const xmlMessage = text.match(/<Message>([^<]{1,500})<\/Message>/i)?.[1];
  const jsonMessage = (() => {
    try {
      const parsed = JSON.parse(text) as { message?: unknown; Message?: unknown };
      const m = parsed.message ?? parsed.Message;
      return typeof m === "string" ? m : null;
    } catch {
      return null;
    }
  })();
  const candidate = (xmlMessage || jsonMessage || text.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  if (!candidate) return null;
  const cleaned = candidate.replace(SECRETISH, "[redacted]").trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

/** Classify a B2 refusal from the sanitized message / code (#5674). */
export function classifyB2Refusal(code: string | null | undefined, message: string | null | undefined): "download_cap" | "permission" | "other" {
  const blob = `${code ?? ""} ${message ?? ""}`.toLowerCase();
  if (/cap|quota|download.?limit|bandwidth|too many download/.test(blob)) return "download_cap";
  if (/accessdenied|unauthorized|forbidden|not authorized|permission/.test(blob)) return "permission";
  return "other";
}

export type B2KeyScope = {
  capabilities: string[];
  bucket_name: string | null;
  name_prefix: string | null;
};

/**
 * Native B2 authorize_account: returns capability names and bucket limit only (#5674).
 * Never returns the authorization token, account id, or API URLs.
 */
export async function diagnoseB2KeyScope(
  env: B2Env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; scope: B2KeyScope } | { ok: false; error: string }> {
  const e = (env ?? {}) as Record<string, unknown>;
  const readKeyId = String(e.B2_READ_KEY_ID ?? "").trim();
  const readAppKey = String(e.B2_READ_APP_KEY ?? "").trim();
  const useRead = readKeyId.length > 0 && readAppKey.length > 0;
  const keyId = useRead ? readKeyId : String(e.B2_KEY_ID ?? "").trim();
  const appKey = useRead ? readAppKey : String(e.B2_APP_KEY ?? "").trim();
  if (!keyId || !appKey) return { ok: false, error: "B2 key not configured" };
  const basic = btoa(`${keyId}:${appKey}`);
  let res: Response;
  try {
    res = await fetchImpl("https://api.backblazeb2.com/b2api/v2/b2_authorize_account", {
      method: "GET",
      headers: { Authorization: `Basic ${basic}` },
    });
  } catch {
    return { ok: false, error: "B2 authorize unreachable" };
  }
  if (!res.ok) return { ok: false, error: "B2 authorize refused" };
  let body: any;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: "B2 authorize response unreadable" };
  }
  const allowed = body?.allowed ?? {};
  const capabilities = Array.isArray(allowed.capabilities)
    ? allowed.capabilities.filter((c: unknown) => typeof c === "string").map((c: string) => c.slice(0, 64))
    : [];
  const bucketName = typeof allowed.bucketName === "string" ? allowed.bucketName.slice(0, 128) : null;
  const namePrefix = typeof allowed.namePrefix === "string" ? allowed.namePrefix.slice(0, 256) : null;
  return { ok: true, scope: { capabilities, bucket_name: bucketName, name_prefix: namePrefix } };
}

/**
 * Why signing is or is not active, as yes/no facts only (#5131). Never returns a key,
 * key id or secret. The region and the expected bucket name are not secrets.
 */
export function diagnoseB2Signing(env: B2Env, expectedBucket = "LouGehrigFanClub") {
  const e = (env ?? {}) as Record<string, unknown>;
  const rawEndpoint = String(e.B2_ENDPOINT ?? "").trim();
  const endpoint = normalizeEndpoint(rawEndpoint);
  const bucket = String(e.B2_BUCKET ?? "").trim();
  const region = endpoint ? new URL(endpoint).hostname.match(/^s3\.([^.]+)\.backblazeb2\.com$/)?.[1] ?? null : null;
  return {
    signing_enabled: readConfig(env) !== null,
    endpoint_present: rawEndpoint.length > 0,
    endpoint_starts_with_https: rawEndpoint.startsWith("https://"),
    endpoint_normalized_host_shape_ok: region !== null,
    region,
    bucket_present: bucket.length > 0,
    bucket_equals_expected: bucket === expectedBucket,
    bucket_contains_slash: bucket.includes("/"),
    read_key_pair_present:
      String(e.B2_READ_KEY_ID ?? "").trim().length > 0 && String(e.B2_READ_APP_KEY ?? "").trim().length > 0,
    key_id_present: String(e.B2_KEY_ID ?? "").trim().length > 0,
    key_id_length: String(e.B2_KEY_ID ?? "").trim().length,
    read_key_id_length: String(e.B2_READ_KEY_ID ?? "").trim().length,
    app_key_present: String(e.B2_APP_KEY ?? "").trim().length > 0,
    public_base_url_set: String(e.PUBLIC_B2_BASE_URL ?? "").trim().length > 0,
  };
}
