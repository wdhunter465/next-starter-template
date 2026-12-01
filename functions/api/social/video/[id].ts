// GET /api/social/video/<reel id>
// Serves the MP4 of an approved Thursday reel, and only once that reel's publish time has arrived
// (#5605). Facebook, Instagram and X fetch the video from a public address; the main B2 bucket is
// private (#5131), so the site streams only `social-reels/<reel id>.mp4` for a queued, approved,
// due reel. Nothing else in the bucket is reachable through this route. Range requests are answered
// with 206 so platforms may fetch in ranges.

import { findReel, isReelPublished, reelVideoObjectKey } from "../../../_lib/social-reel-queue";
import { signB2Url } from "../../../_lib/b2-presign";

function notFound(): Response {
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}

function reelObjectUrl(env: Record<string, unknown>, reelId: string): string | null {
  const endpointRaw = String(env.B2_ENDPOINT ?? "").trim();
  if (!endpointRaw) return null;
  const withScheme = /^https?:\/\//i.test(endpointRaw)
    ? endpointRaw.replace(/^http:\/\//i, "https://")
    : `https://${endpointRaw}`;
  let origin = "";
  try {
    origin = new URL(withScheme).origin;
  } catch {
    return null;
  }
  const bucket = String(env.B2_BUCKET ?? "").trim() || "LouGehrigFanClub";
  // Key comes only from the queued reel id via reelVideoObjectKey — never from a free-form path.
  return `${origin}/${bucket}/${reelVideoObjectKey(reelId)}`;
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const { env, params, request } = context;
  const id = String(params?.id ?? "").replace(/\.mp4$/i, "");

  const reel = findReel(id);
  if (!reel || !isReelPublished(reel)) return notFound();

  const objectUrl = reelObjectUrl(env, reel.id);
  if (!objectUrl) return notFound();

  try {
    const signed = await signB2Url(env, objectUrl);
    if (signed === objectUrl && !/^https:\/\/[^/]*backblazeb2\.com\//.test(objectUrl)) {
      return notFound();
    }

    const range = request.headers.get("Range");
    const upstreamHeaders: HeadersInit = {};
    if (range) upstreamHeaders.Range = range;

    const upstream = await fetch(signed, { headers: upstreamHeaders });
    if (upstream.status === 404) return notFound();
    if (!upstream.ok && upstream.status !== 206) {
      return new Response("Video unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });
    }

    const type = upstream.headers.get("Content-Type") ?? "video/mp4";
    if (!type.startsWith("video/") && upstream.status !== 206) {
      return new Response("Video unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });
    }

    const headers = new Headers();
    headers.set("Content-Type", "video/mp4");
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "no-store");
    const length = upstream.headers.get("Content-Length");
    if (length) headers.set("Content-Length", length);
    const contentRange = upstream.headers.get("Content-Range");
    if (contentRange) headers.set("Content-Range", contentRange);

    return new Response(upstream.body, {
      status: upstream.status === 206 ? 206 : 200,
      headers,
    });
  } catch {
    return new Response("Video unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });
  }
};
