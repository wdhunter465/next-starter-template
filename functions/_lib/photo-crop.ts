/**
 * Per-photo crop box (#5765). Coordinates are pixels on the untouched original.
 * Shared math for D1 rows, rendition validation, and Cloudflare media routes.
 */

export type PhotoCropBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PhotoCropDecision = "cropped" | "none_needed";

export type PhotoCropRecord = {
  crop: PhotoCropBox | null;
  decision: PhotoCropDecision | null;
  reviewedAt: string | null;
};

function asInt(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  const t = Math.trunc(n);
  return t === n ? t : null;
}

/** True when the box sits fully inside the original and has positive area. */
export function isValidCropBox(
  sourceWidth: number,
  sourceHeight: number,
  box: PhotoCropBox,
): boolean {
  const sw = Math.trunc(sourceWidth);
  const sh = Math.trunc(sourceHeight);
  if (!(sw > 0 && sh > 0)) return false;
  const { x, y, width, height } = box;
  if (![x, y, width, height].every((n) => Number.isInteger(n) && n >= 0)) return false;
  if (!(width > 0 && height > 0)) return false;
  if (x + width > sw || y + height > sh) return false;
  // Reject a no-op full-frame box as "cropped" — callers should use none_needed / clear.
  if (x === 0 && y === 0 && width === sw && height === sh) return false;
  return true;
}

/**
 * Normalize raw row / API fields into a crop box, or null when absent/invalid.
 * When source dimensions are known, the box must fit; when unknown, only shape is checked.
 */
export function normalizeCropBox(
  raw: {
    x?: unknown;
    y?: unknown;
    width?: unknown;
    height?: unknown;
    crop_x?: unknown;
    crop_y?: unknown;
    crop_w?: unknown;
    crop_h?: unknown;
  } | null | undefined,
  sourceWidth?: number | null,
  sourceHeight?: number | null,
): PhotoCropBox | null {
  if (!raw) return null;
  const x = asInt(raw.x ?? raw.crop_x);
  const y = asInt(raw.y ?? raw.crop_y);
  const width = asInt(raw.width ?? raw.crop_w);
  const height = asInt(raw.height ?? raw.crop_h);
  if (x === null || y === null || width === null || height === null) return null;
  if (x < 0 || y < 0 || width <= 0 || height <= 0) return null;
  const box = { x, y, width, height };
  if (
    typeof sourceWidth === "number" &&
    typeof sourceHeight === "number" &&
    sourceWidth > 0 &&
    sourceHeight > 0
  ) {
    return isValidCropBox(sourceWidth, sourceHeight, box) ? box : null;
  }
  return box;
}

/** Build a crop box from pixel insets trimmed from each edge. */
export function cropBoxFromInsets(
  sourceWidth: number,
  sourceHeight: number,
  insets: { top?: unknown; right?: unknown; bottom?: unknown; left?: unknown },
): PhotoCropBox | null {
  const sw = Math.trunc(sourceWidth);
  const sh = Math.trunc(sourceHeight);
  if (!(sw > 0 && sh > 0)) return null;
  const top = asInt(insets.top) ?? 0;
  const right = asInt(insets.right) ?? 0;
  const bottom = asInt(insets.bottom) ?? 0;
  const left = asInt(insets.left) ?? 0;
  if (top < 0 || right < 0 || bottom < 0 || left < 0) return null;
  const width = sw - left - right;
  const height = sh - top - bottom;
  return normalizeCropBox({ x: left, y: top, width, height }, sw, sh);
}

/** Effective source size after crop (or the full original when no crop). */
export function effectiveSourceDimensions(
  sourceWidth: number,
  sourceHeight: number,
  crop: PhotoCropBox | null | undefined,
): { width: number; height: number } | { ok: false; error: string } {
  const sw = Math.trunc(sourceWidth);
  const sh = Math.trunc(sourceHeight);
  if (!(sw > 0 && sh > 0)) {
    return { ok: false, error: "sourceWidth and sourceHeight must be positive integers." };
  }
  if (!crop) return { width: sw, height: sh };
  if (!isValidCropBox(sw, sh, crop)) {
    return { ok: false, error: "Crop box is outside the original or has no area." };
  }
  return { width: crop.width, height: crop.height };
}

export function parseCropDecision(value: unknown): PhotoCropDecision | null {
  const s = typeof value === "string" ? value.trim() : "";
  if (s === "cropped" || s === "none_needed") return s;
  return null;
}

/** Read crop fields from a photos row (SELECT * / explicit columns). */
export function cropRecordFromPhotoRow(row: Record<string, unknown> | null | undefined): PhotoCropRecord {
  if (!row) return { crop: null, decision: null, reviewedAt: null };
  const decision = parseCropDecision(row.crop_decision);
  const crop = normalizeCropBox(row);
  const reviewedAt =
    typeof row.crop_reviewed_at === "string" && row.crop_reviewed_at.trim()
      ? row.crop_reviewed_at.trim()
      : null;
  if (decision === "cropped" && crop) {
    return { crop, decision, reviewedAt };
  }
  if (decision === "none_needed") {
    return { crop: null, decision, reviewedAt };
  }
  // Orphan box without decision: treat as cropped when shape is valid.
  if (crop) return { crop, decision: "cropped", reviewedAt };
  return { crop: null, decision: null, reviewedAt };
}
