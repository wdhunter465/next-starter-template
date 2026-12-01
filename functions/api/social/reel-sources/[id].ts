// GET /api/social/reel-sources/<reel id>
// Bridge-token only (#5605). For an approved reel due within 48 hours, returns the 10 photos' B2
// object keys and alt texts so the render job can build the MP4. Never returns a signed link or a
// secret. If any of the 10 photos is no longer rights-cleared, answers 409 naming that photo.

import { requireScheduledContentBridge } from "../../../_lib/scheduled-content-auth";
import { findReel, isReelRenderable } from "../../../_lib/social-reel-queue";
import { rightsClearedClause } from "../../../_lib/rights-hold";
import { normalizePhotoUrl } from "../../../_lib/photo-url";

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function notFound(): Response {
  return json({ ok: false, error: "not found" }, 404);
}

/** Extract the B2 object key from a stored photo URL. Never returns a signed query string. */
function photoObjectKey(storedUrl: string, bucket = "LouGehrigFanClub"): string | null {
  const s3 = storedUrl.match(/^https:\/\/s3\.[^/]+\.backblazeb2\.com\/([^?]+)/i);
  if (s3) {
    const path = decodeURIComponent(s3[1]).replace(/^\/+/, "");
    if (path.startsWith(`${bucket}/`)) return path.slice(bucket.length + 1);
    return path;
  }
  const friendly = storedUrl.match(/^https:\/\/f\d+\.backblazeb2\.com\/file\/([^/]+)\/(.+?)(?:\?|$)/i);
  if (friendly) return decodeURIComponent(friendly[2]);
  return null;
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const { env, params, request } = context;
  const auth = requireScheduledContentBridge(request, env);
  if (!auth.ok) return auth.response;

  const id = String(params?.id ?? "");
  const reel = findReel(id);
  if (!reel || !isReelRenderable(reel)) return notFound();
  if (!env?.DB) return json({ ok: false, error: "DB binding unavailable" }, 503);

  const photos: Array<{ photo_id: number; key: string; alt_text: string }> = [];
  for (let i = 0; i < reel.photo_ids.length; i++) {
    const photoId = reel.photo_ids[i];
    const altText = reel.alt_texts[i] ?? "";
    const row = await env.DB.prepare(
      `SELECT url FROM photos WHERE id = ? AND ${rightsClearedClause()} LIMIT 1;`,
    )
      .bind(photoId)
      .first();
    if (!row?.url) {
      return json(
        { ok: false, error: "photo not rights-cleared", photo_id: photoId },
        409,
      );
    }
    const stored = normalizePhotoUrl({
      rawUrl: row.url,
      request,
      publicB2BaseUrl: env.PUBLIC_B2_BASE_URL,
    });
    const key = photoObjectKey(stored);
    if (!key) {
      return json({ ok: false, error: "photo key unavailable", photo_id: photoId }, 502);
    }
    photos.push({ photo_id: photoId, key, alt_text: altText });
  }

  return json({ ok: true, reel_id: reel.id, photos }, 200);
};
