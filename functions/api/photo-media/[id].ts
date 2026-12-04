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

export const PHOTO_MEDIA_CACHE_SECONDS = 3600;

function plain(status: number, text: string): Response {
  return new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const { env, params, request } = context;
  const idText = String(params?.id ?? "").replace(/\.(jpe?g|png|webp|gif)$/i, "");
  if (!/^[1-9][0-9]{0,9}$/.test(idText)) return plain(400, "Invalid id");

  // Edge cache (Cloudflare Cache API), keyed on the request address. A hit never touches D1 or B2.
  const edge: any = (globalThis as any).caches?.default;
  const cacheKey = new Request(new URL(request.url).origin + `/api/photo-media/${idText}`, { method: "GET" });
  if (edge) {
    try {
      const hit = await edge.match(cacheKey);
      if (hit) return hit;
    } catch {
      /* a cache failure falls through to a normal read */
    }
  }

  try {
    const row = await env.DB.prepare(`SELECT url FROM photos WHERE id = ? AND ${rightsClearedClause()} LIMIT 1;`)
      .bind(Number(idText))
      .first();
    if (!row?.url) return plain(404, "Not found");

    const stored = normalizePhotoUrl({ rawUrl: row.url, request, publicB2BaseUrl: env.PUBLIC_B2_BASE_URL });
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
      },
    });
    if (edge && typeof context.waitUntil === "function") {
      try {
        context.waitUntil(edge.put(cacheKey, response.clone()));
      } catch {
        /* the photo is still served */
      }
    }
    return response;
  } catch {
    return plain(502, "Image unavailable");
  }
};
