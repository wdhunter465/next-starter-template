// #5686: the address the site hands a browser for a stored photo. It is same-origin and carries the D1
// `photos.id`, never a bucket key or a B2 address. `/api/photo-media/<id>` looks the stored B2 address up
// in D1 and fetches the object inside Cloudflare (B2 <---> Cloudflare is free and outside the daily
// download cap), so the browser never downloads from B2.

export const PHOTO_MEDIA_PATH = "/api/photo-media";

/** Same-origin address for a `photos` row, or null when the id is not a positive integer. */
export function photoMediaUrl(id: unknown): string | null {
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? `${PHOTO_MEDIA_PATH}/${n}` : null;
}
