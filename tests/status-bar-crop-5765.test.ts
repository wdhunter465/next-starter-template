import { describe, expect, it } from 'vitest';

import {
  defaultStatusBarTopInset,
  detectStatusBarBandHeight,
  isIosScreenSize,
  suggestStatusBarCrop,
} from '../functions/_lib/status-bar-crop';

function solidRgba(width: number, height: number, rgb: [number, number, number], y0: number, y1: number) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const [r, g, b] = y >= y0 && y < y1 ? rgb : [40, 90, 40];
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = 255;
    }
  }
  return out;
}

describe('status-bar crop suggestion (#5765 PR3)', () => {
  it('flags IMG_5864-class iPad PNG and suggests a top trim', () => {
    const result = suggestStatusBarCrop({
      fileName: 'IMG_5864.png',
      format: 'png',
      dimensions: { width: 1668, height: 2388 },
      cameraData: false,
    });
    expect(result.likely).toBe(true);
    expect(result.suggestedTopInset).toBe(defaultStatusBarTopInset(1668, 2388));
    expect(result.suggestedCrop).toEqual({
      x: 0,
      y: result.suggestedTopInset,
      width: 1668,
      height: 2388 - result.suggestedTopInset,
    });
  });

  it('does not flag a non-screenshot camera-sized JPEG', () => {
    const result = suggestStatusBarCrop({
      fileName: 'DSC_1001.jpg',
      format: 'jpeg',
      dimensions: { width: 4000, height: 3000 },
      cameraData: true,
    });
    expect(result.likely).toBe(false);
  });

  it('does not flag an iOS-sized JPEG even without cameraData (PNG-only)', () => {
    const result = suggestStatusBarCrop({
      fileName: 'phone.jpg',
      format: 'jpeg',
      dimensions: { width: 1536, height: 2048 },
      cameraData: false,
    });
    expect(result.likely).toBe(false);
    expect(result.reason).toMatch(/not PNG/i);
  });

  it('does not flag a PNG that is not an iOS screen size', () => {
    expect(isIosScreenSize({ width: 3000, height: 2000 })).toBe(false);
    const result = suggestStatusBarCrop({
      fileName: 'scan.png',
      format: 'png',
      dimensions: { width: 3000, height: 2000 },
      cameraData: false,
    });
    expect(result.likely).toBe(false);
  });

  it('refines the top inset from a flat status-bar band in RGBA', () => {
    const w = 1668;
    const h = 400;
    const rgba = solidRgba(w, h, [245, 245, 245], 0, 48);
    const band = detectStatusBarBandHeight(rgba, w, h);
    expect(band).toBeGreaterThanOrEqual(40);
    expect(band).toBeLessThanOrEqual(56);

    const result = suggestStatusBarCrop({
      format: 'png',
      dimensions: { width: w, height: 2388 },
      cameraData: false,
      rgba: solidRgba(w, 2388, [245, 245, 245], 0, 48),
    });
    expect(result.likely).toBe(true);
    expect(result.suggestedTopInset).toBeGreaterThanOrEqual(40);
  });
});
