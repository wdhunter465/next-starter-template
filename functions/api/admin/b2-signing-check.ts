// GET /api/admin/b2-signing-check
// Explains why signed B2 links are or are not active (#5131 / #5674):
// yes/no facts about the B2 settings, the HTTP status B2 gives to one signed request for
// a stored photo, a sanitized B2 error Message, and the key's capabilities / bucket limit
// from authorize_account. No key, key id, secret, signature or full signed URL is returned.
//
// Auth (#5674): admin member session (unchanged), OR the scheduled-content bridge token
// (SCHEDULED_CONTENT_BRIDGE_TOKEN) so a GitHub job can call the same diagnostic read-only.

import { requireAdminMember } from "../../_lib/session";
import { requireScheduledContentBridge } from "../../_lib/scheduled-content-auth";
import {
  classifyB2Refusal,
  diagnoseB2KeyScope,
  diagnoseB2Signing,
  sanitizeB2ErrorMessage,
  signB2Url,
} from "../../_lib/b2-presign";

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function addressForm(url: string): string {
  if (/^https:\/\/s3\.[^./]+\.backblazeb2\.com\//.test(url)) return "s3-endpoint address";
  if (/^https:\/\/f\d+\.backblazeb2\.com\/file\//.test(url)) return "friendly download address";
  return "other address";
}

function hasBearer(request: Request): boolean {
  return /^Bearer\s+\S+/i.test(request.headers.get("Authorization") || "");
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const env = context.env ?? {};
  const request: Request = context.request;
  let db: any = null;
  let authVia: "admin_session" | "bridge_token" = "admin_session";

  if (hasBearer(request)) {
    const bridge = requireScheduledContentBridge(request, env);
    if (!bridge.ok) return bridge.response;
    if (!env.DB) return json({ ok: false, error: "database unavailable" }, 503);
    db = env.DB;
    authVia = "bridge_token";
  } else {
    const auth = await requireAdminMember(context);
    if (!auth.ok) return json(auth.body, auth.status);
    db = auth.db;
  }

  const settings = diagnoseB2Signing(env);
  const keyScope = await diagnoseB2KeyScope(env);

  let sample: Record<string, unknown> = { available: false };
  try {
    const row = (await db
      .prepare("SELECT url FROM photos WHERE url IS NOT NULL AND url <> '' ORDER BY id DESC LIMIT 1")
      .first()) as { url?: string } | null;
    if (row?.url) {
      const signed = await signB2Url(env, row.url);
      sample = { available: true, address_form: addressForm(row.url), signed: signed !== row.url };
      if (signed !== row.url) {
        const res = await fetch(signed, { method: "GET", headers: { Range: "bytes=0-0" } });
        const text = res.ok ? "" : await res.text().catch(() => "");
        const b2_error_code = text.match(/<Code>([^<]{1,60})<\/Code>/)?.[1] ?? null;
        const b2_error_message = sanitizeB2ErrorMessage(text);
        sample = {
          ...sample,
          b2_status: res.status,
          b2_error_code,
          b2_error_message,
          b2_refusal_kind: res.ok ? null : classifyB2Refusal(b2_error_code, b2_error_message),
        };
      }
    }
  } catch {
    sample = { ...sample, error: "sample request failed" };
  }

  return json(
    {
      ok: true,
      auth_via: authVia,
      settings,
      key_scope: keyScope.ok ? keyScope.scope : { error: keyScope.error },
      sample,
    },
    200,
  );
};
