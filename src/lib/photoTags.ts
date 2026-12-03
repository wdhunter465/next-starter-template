// #5658: photo tags written by the upload and duplicate-check tooling are for machines, not members.
// `phash:<hex>` is the perceptual hash used to spot duplicates, `bulk_batch:<id>` names the upload batch and
// `screenshot:<flag>` is the screenshot check. They stay on the record; the gallery just does not show them.

const MACHINE_TAG_PREFIXES = ['phash:', 'bulk_batch:', 'screenshot:'] as const;

/** True for a tag the tooling wrote (case-insensitive, ignores surrounding spaces). */
export function isMachineTag(tag: string): boolean {
  const value = String(tag ?? '').trim().toLowerCase();
  return MACHINE_TAG_PREFIXES.some((prefix) => value.startsWith(prefix));
}

/** The human-readable tags in a comma, semicolon or bar separated tag field, in their original order. */
export function visibleTags(raw: string | null | undefined): string[] {
  return String(raw ?? '')
    .split(/[,;|]/)
    .map((part) => part.trim())
    .filter((part) => part && !isMachineTag(part));
}

/** The same tags as one line for a caption, or an empty string when there are none. */
export function visibleTagText(raw: string | null | undefined): string {
  return visibleTags(raw).join(',');
}
