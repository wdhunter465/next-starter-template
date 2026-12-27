// GET /api/photo-media/<photos.id>   (#5686)
// Serves one stored photo through Cloudflare. Topology (Product Authority, 2026-12-04):
// B2 <---> Cloudflare <---> browser. The address carries the D1 photo id, not a bucket key. The route reads
// `photos.url` from D1, applies the public-display gate (rightsClearedClause, #5467: the same gate the photo
// APIs apply, so it serves nothing those APIs would not list), fetches the object from the private bucket
// with a short-lived signed read inside Cloudflare, and streams it back with cache headers. Backblaze counts
// only downloads served directly to clients outside Cloudflare toward the daily cap.
//
// Caching: the browser and the Cloudflare edge may keep a photo for one hour, the same lifetime the signed
// links had, so a photo marked blocked stops being served within an hour. A B2 failure is never cached and
// never answered with a B2 address.

import { normalizePhotoUrl } from "../../_lib/photo-url";
import { signB2Url } from "../../_lib/b2-presign";
import { rightsClearedClause } from "../../_lib/rights-hold";
import { lgfcDisplayFilename } from "../../_lib/content-pipeline-media-key";
import { isUseDecisionShadowEnabled, masterPermittedIds, shadowCompare } from "../../_lib/use-decision-shadow";

function photoHeldBack(status: unknown): boolean {
  const value = status == null || status === "" ? "unreviewed" : String(status);
  return value === "blocked" || value === "copyright_restricted";
}

function schedulePhotoShadow(context: any, photoId: number, legacyAnswer: "permit" | "deny") {
  if (!isUseDecisionShadowEnabled(context?.env)) return;
  const run = async () => {
    try {
      await shadowCompare({
        db: context?.env?.DB,
        env: context?.env,
        surface: "photo-media",
        assetKind: "photo",
        assetId: photoId,
        channel: "website",
        legacyAnswer,
      });
    } catch {
      /* shadow failures never reach the caller */
    }
  };
  try {
    if (typeof context?.waitUntil === "function") context.waitUntil(run());
  } catch {
    /* the media response is already built */
  }
}

function scheduleHeldBackShadow(context: any, photoId: number) {
  if (!isUseDecisionShadowEnabled(context?.env)) return;
  const run = async () => {
    try {
      const row = await context?.env?.DB?.prepare("SELECT id, rights_status FROM photos WHERE id = ? LIMIT 1")
        ?.bind(photoId)
        ?.first();
      if (row && photoHeldBack(row.rights_status)) {
        await shadowCompare({
          db: context?.env?.DB,
          env: context?.env,
          surface: "photo-media",
          assetKind: "photo",
          assetId: photoId,
          channel: "website",
          legacyAnswer: "deny",
        });
      }
    } catch {
      /* shadow failures never reach the caller */
    }
  };
  try {
    if (typeof context?.waitUntil === "function") context.waitUntil(run());
  } catch {
    /* the media response is already built */
  }
}

export const PHOTO_MEDIA_CACHE_SECONDS = 3600;

function plain(status: number, text: string): Response {
  return new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const { env, params, request } = context;
  const idText = String(params?.id ?? "").replace(/\.(jpe?g|png|webp|gif)$/i, "");
  if (!/^[1-9][0-9]{0,9}$/.test(idText)) return plain(400, "Invalid id");

  const requestUrl = new URL(request.url);
  // Admin crop editor needs the untouched original pixel grid (#5765 review).
  const forceOriginal = requestUrl.searchParams.get("original") === "1";

  // Edge cache (Cloudflare Cache API), keyed on the request address. A hit never touches D1 or B2.
  // original=1 uses a distinct key so cropped public responses stay separate.
  const edge: any = (globalThis as any).caches?.default;
  const cachePath = forceOriginal
    ? `/api/photo-media/${idText}?original=1`
    : `/api/photo-media/${idText}`;
  const cacheKey = new Request(new URL(request.url).origin + cachePath, { method: "GET" });
  if (edge) {
    try {
      const hit = await edge.match(cacheKey);
      if (hit) {
        schedulePhotoShadow(context, Number(idText), "permit");
        return hit;
      }
    } catch {
      /* a cache failure falls through to a normal read */
    }
  }

  try {
    const photoId = Number(idText);
    const row = await env.DB.prepare(
      `SELECT url, crop_decision, crop_x, crop_y, crop_w, crop_h, source_filename
         FROM photos WHERE id = ? AND ${rightsClearedClause()} LIMIT 1;`,
    )
      .bind(photoId)
      .first();
    if (!row?.url) {
      const missing = plain(404, "Not found");
      scheduleHeldBackShadow(context, photoId);
      return missing;
    }
    const livePermitted = await masterPermittedIds({ db: env.DB, env, assetKind: "photo", ids: [photoId], channel: "website" });
    if (!livePermitted.has(photoId)) return plain(404, "Not found");
    const downloadName = lgfcDisplayFilename(
      photoId,
      typeof (row as { source_filename?: string }).source_filename === "string"
        ? String((row as { source_filename?: string }).source_filename)
        : `photo-${photoId}`,
    );

    // When a crop is saved, prefer a ready large/medium rendition (already cropped at
    // generation time, #5765 PR1). Worker-side pixel crop of the original lands with
    // admin regen + later Cloudflare transform work; this keeps serving on the CF path.
    // Note: ready renditions and this edge cache can stay stale for up to PHOTO_MEDIA_CACHE_SECONDS
    // after a crop is saved or cleared — regenerate renditions or wait for cache expiry.
    let stored = normalizePhotoUrl({ rawUrl: row.url, request, publicB2BaseUrl: env.PUBLIC_B2_BASE_URL });
    if (
      !forceOriginal &&
      String((row as { crop_decision?: string }).crop_decision || "") === "cropped"
    ) {
      try {
        const rendition = await env.DB.prepare(
          `SELECT url FROM content_inventory_media_renditions
            WHERE media_id = ? AND status = 'ready' AND size IN ('large', 'medium')
            ORDER BY CASE size WHEN 'large' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END
            LIMIT 1`,
        )
          .bind(photoId)
          .first();
        if (rendition?.url) {
          stored = normalizePhotoUrl({
            rawUrl: String(rendition.url),
            request,
            publicB2BaseUrl: env.PUBLIC_B2_BASE_URL,
          });
        }
      } catch {
        /* fall through to the original object */
      }
    }

    const signed = await signB2Url(env, stored);
    // Fail closed: only an address in our bucket is fetched, and never an unsigned one.
    if (signed === stored || !/^https:\/\/[^/]*backblazeb2\.com\//.test(stored)) return plain(404, "Not found");

    let upstream: Response;
    try {
      upstream = await fetch(signed);
    } catch {
      return plain(502, "Image unavailable");
    }
    const type = upstream.headers.get("Content-Type") ?? "";
    if (!upstream.ok || !type.startsWith("image/")) return plain(502, "Image unavailable");

    const response = new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": type,
        "Cache-Control": `public, max-age=${PHOTO_MEDIA_CACHE_SECONDS}, s-maxage=${PHOTO_MEDIA_CACHE_SECONDS}`,
        "X-Content-Type-Options": "nosniff",
        // #5766: downloads / Save As use the LGFC_ display name.
        "Content-Disposition": `inline; filename="${downloadName.replace(/"/g, "")}"`,
      },
    });
    if (edge && typeof context.waitUntil === "function") {
      try {
        context.waitUntil(edge.put(cacheKey, response.clone()));
      } catch {
        /* the photo is still served */
      }
    }
    schedulePhotoShadow(context, photoId, "permit");
    return response;
  } catch {
    return plain(502, "Image unavailable");
  }
};
