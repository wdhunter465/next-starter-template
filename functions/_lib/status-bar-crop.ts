/**
 * #5765 PR3: suggest (never apply) a crop that removes an iOS-style status bar
 * from a device screenshot. Product Authority confirms in the admin crop UI.
 */

import type { PhotoCropBox } from "./photo-crop";
import { cropBoxFromInsets } from "./photo-crop";
import type { PhotoUploadDimensions, PhotoUploadImageFormat } from "./photo-upload-validation";
import { hasCameraData } from "./screenshot-detection";

export type StatusBarSuggestion = {
  likely: boolean;
  reason: string;
  /** Suggested top inset in pixels (0 when not likely). */
  suggestedTopInset: number;
  suggestedCrop: PhotoCropBox | null;
};

// Portrait width x height of common iPhone / iPad screens (either orientation).
const IOS_SCREEN_SIZES: ReadonlyArray<readonly [number, number]> = [
  [750, 1334], [828, 1792], [1080, 1920], [1125, 2436], [1170, 2532], [1179, 2556], [1206, 2622],
  [1242, 2208], [1242, 2688], [1284, 2778], [1290, 2796], [1320, 2868],
  [1536, 2048], [1620, 2160], [1640, 2360], [1668, 2388], [2048, 2732],
];

/** Typical status-bar heights (device pixels) for known iOS screens — portrait short edge first. */
const STATUS_BAR_TOP_BY_SHORT_EDGE: Record<number, number> = {
  750: 40,
  828: 44,
  1080: 48,
  1125: 44,
  1170: 47,
  1179: 54,
  1206: 54,
  1242: 44,
  1284: 47,
  1290: 54,
  1320: 54,
  1536: 40,
  1620: 48,
  1640: 48,
  1668: 48, // iPad Pro 11" @2x — IMG_5864.png class
  2048: 40,
};

export function isIosScreenSize(dimensions: PhotoUploadDimensions | null | undefined): boolean {
  if (!dimensions) return false;
  const { width, height } = dimensions;
  return IOS_SCREEN_SIZES.some(([w, h]) => (width === w && height === h) || (width === h && height === w));
}

export function defaultStatusBarTopInset(width: number, height: number): number {
  const short = Math.min(Math.trunc(width), Math.trunc(height));
  return STATUS_BAR_TOP_BY_SHORT_EDGE[short] ?? Math.max(24, Math.round(short * 0.03));
}

/**
 * Sample top rows of an RGBA buffer (row-major, 4 bytes/pixel).
 * Returns the first row index where vertical contrast rises — approximate band bottom.
 */
export function detectStatusBarBandHeight(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  opts?: { maxScanRows?: number },
): number | null {
  const w = Math.trunc(width);
  const h = Math.trunc(height);
  if (!(w > 0 && h > 0) || rgba.length < w * h * 4) return null;
  const maxScan = Math.min(h - 2, Math.max(16, opts?.maxScanRows ?? Math.round(h * 0.12)));

  const rowMeanLuma = (y: number): number => {
    let sum = 0;
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      const i = row + x * 4;
      sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    }
    return sum / w;
  };

  const rowVariance = (y: number, mean: number): number => {
    let sum = 0;
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      const i = row + x * 4;
      const luma = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      const d = luma - mean;
      sum += d * d;
    }
    return sum / w;
  };

  // Status bars are usually flat (low horizontal variance) vs photo content.
  const flat: boolean[] = [];
  for (let y = 0; y < maxScan; y++) {
    const mean = rowMeanLuma(y);
    flat.push(rowVariance(y, mean) < 180);
  }

  // Find a run of flat rows from the top, then a jump in mean luma or loss of flatness.
  let bandEnd = 0;
  while (bandEnd < flat.length && flat[bandEnd]) bandEnd++;
  if (bandEnd < 12) return null; // too short to be a status bar

  const topMean = rowMeanLuma(Math.min(4, bandEnd - 1));
  for (let y = bandEnd; y < Math.min(maxScan, bandEnd + 8); y++) {
    const mean = rowMeanLuma(y);
    if (Math.abs(mean - topMean) > 18 || !flat[y]) {
      return Math.min(h - 1, Math.max(bandEnd, y));
    }
  }
  return bandEnd >= 12 ? bandEnd : null;
}

export type StatusBarSuggestInput = {
  fileName?: string;
  format: PhotoUploadImageFormat | string;
  dimensions: PhotoUploadDimensions | null;
  bytes?: Uint8Array;
  cameraData?: boolean;
  /** Optional decoded RGBA for pixel band detection (browser canvas / sharp raw). */
  rgba?: Uint8Array | Uint8ClampedArray;
};

/**
 * Suggest a status-bar crop. Never mutates storage. `likely` is false for
 * normal camera photos (EXIF / non-screen size / non-PNG).
 */
export function suggestStatusBarCrop(input: StatusBarSuggestInput): StatusBarSuggestion {
  const dims = input.dimensions;
  const width = dims?.width ?? 0;
  const height = dims?.height ?? 0;
  const format = String(input.format || "").toLowerCase();

  if (!(width > 0 && height > 0)) {
    return { likely: false, reason: "missing dimensions", suggestedTopInset: 0, suggestedCrop: null };
  }

  if (format !== "png") {
    return { likely: false, reason: "not PNG", suggestedTopInset: 0, suggestedCrop: null };
  }

  if (!isIosScreenSize(dims)) {
    return { likely: false, reason: "not an iOS screen size", suggestedTopInset: 0, suggestedCrop: null };
  }

  const camera =
    typeof input.cameraData === "boolean"
      ? input.cameraData
      : input.bytes
        ? hasCameraData(input.bytes, "png")
        : false;
  if (camera) {
    return { likely: false, reason: "has camera metadata", suggestedTopInset: 0, suggestedCrop: null };
  }

  let top = defaultStatusBarTopInset(width, height);
  let reason =
    "PNG at an iOS screen size with no camera data — likely status bar (default inset)";

  if (input.rgba) {
    const detected = detectStatusBarBandHeight(input.rgba, width, height);
    if (detected && detected > 8 && detected < height * 0.2) {
      top = detected;
      reason = "status-bar band detected along the top edge";
    }
  }

  const crop = cropBoxFromInsets(width, height, { top, right: 0, bottom: 0, left: 0 });
  if (!crop) {
    return { likely: false, reason: "could not build crop", suggestedTopInset: 0, suggestedCrop: null };
  }

  return {
    likely: true,
    reason,
    suggestedTopInset: top,
    suggestedCrop: crop,
  };
}
