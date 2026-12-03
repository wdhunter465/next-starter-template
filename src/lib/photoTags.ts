/**
 * Photo tags that the system writes for its own bookkeeping (bulk-upload batch id,
 * perceptual hash for duplicate detection, screenshot check flag). They are stored in `photos.tags` but mean
 * nothing to members, so the gallery never shows them (#5663).
 */
const INTERNAL_TAG_PREFIXES = ['phash:', 'bulk_batch:', 'screenshot:'] as const;

export function isInternalPhotoTag(tag: string): boolean {
  const value = tag.trim().toLowerCase();
  return INTERNAL_TAG_PREFIXES.some((prefix) => value.startsWith(prefix));
}

/** Member-facing tags from a comma, semicolon or pipe separated `photos.tags` value. */
export function memberFacingTags(raw: string | null | undefined): string[] {
  return String(raw || '')
    .split(/[,;|]/)
    .map((part) => part.trim())
    .filter((part) => part && !isInternalPhotoTag(part));
}
