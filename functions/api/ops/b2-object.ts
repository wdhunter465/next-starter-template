// GET /api/ops/b2-object?key=<object key>   (#5687)
// Token-protected read route for GitHub jobs. Topology (Product Authority, 2026-12-04):
// B2 <---> Cloudflare <---> GitHub. The job asks the site for an object; the Worker fetches it from the
// private bucket inside Cloudflare (free and uncapped under the Backblaze Bandwidth Alliance) and streams it
// back, so the job never downloads from B2 directly (those downloads count toward the daily cap).
//
// - Bridge token only (SCHEDULED_CONTENT_BRIDGE_TOKEN), the same mechanism as the reel and archive routes.
// - Reads only: GET with an optional single `Range`. Nothing is written, listed or deleted.
// - Only media keys are served: a plain relative key with an image or video extension. Anything else
//   (traversal, hidden segments, a key that is a full address, backups or other file types) is refused.
// - Never returns a B2 address, a signed link or a secret; error bodies carry only a status and a short code.

import { requireScheduledContentBridge } from "../../_lib/scheduled-content-auth";
import { signB2Url } from "../../_lib/b2-presign";

const MAX_KEY_LENGTH = 512;
const MEDIA_EXTENSION = /\.(jpe?g|png|webp|gif|mp4)$/i;
const RANGE_PATTERN = /^bytes=\d+-\d*$/;

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** True for a plain relative media key. Exported for tests. */
export function isAllowedKey(key: string): boolean {
  if (!key || key.length > MAX_KEY_LENGTH) return false;
  if (key.startsWith("/") || key.includes("\\") || key.includes("?") || key.includes("#")) return false;
  if (/[\u0000-\u001f\u007f]/.test(key)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(key)) return false;
  const segments = key.split("/");
  if (segments.some((s) => s === "" || s === "." || s === ".." || s.startsWith("."))) return false;
  return MEDIA_EXTENSION.test(key);
}

function objectAddress(env: any, key: string): string | null {
  const raw = String(env?.B2_ENDPOINT ?? "").trim();
  const bucket = String(env?.B2_BUCKET ?? "").trim() || "LouGehrigFanClub";
  if (!raw) return null;
  let origin: string;
  try {
    origin = new URL(/^https?:\/\//i.test(raw) ? raw.replace(/^http:\/\//i, "https://") : `https://${raw}`).origin;
  } catch {
    return null;
  }
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `${origin}/${encodeURIComponent(bucket)}/${encodedKey}`;
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const { env, request } = context;
  const auth = requireScheduledContentBridge(request, env);
  if (!auth.ok) return auth.response;

  const key = new URL(request.url).searchParams.get("key") ?? "";
  if (!isAllowedKey(key)) return json({ ok: false, error: "key not allowed" }, 400);

  const range = request.headers.get("Range");
  if (range !== null && !RANGE_PATTERN.test(range.trim())) return json({ ok: false, error: "unsupported range" }, 416);

  const address = objectAddress(env, key);
  if (!address) return json({ ok: false, error: "B2 is not configured" }, 503);

  let upstream: Response;
  try {
    const signed = await signB2Url(env, address, 300);
    if (signed === address) return json({ ok: false, error: "B2 signing is not configured" }, 503);
    upstream = await fetch(signed, range ? { headers: { Range: range.trim() } } : undefined);
  } catch {
    return json({ ok: false, error: "B2 unreachable" }, 502);
  }

  if (upstream.status === 404) return json({ ok: false, error: "not found" }, 404);
  if (upstream.status !== 200 && upstream.status !== 206) {
    return json({ ok: false, error: "B2 refused the read", b2_status: upstream.status }, 502);
  }

  const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  for (const name of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
};
