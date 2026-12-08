import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  cropBoxFromInsets,
  cropRecordFromPhotoRow,
  effectiveSourceDimensions,
  isValidCropBox,
  normalizeCropBox,
} from '../functions/_lib/photo-crop';
import { computeRenditionDimensions, validatePersistedRenditionDimensions } from '../functions/_lib/content-inventory-media';
import * as srcCrop from '../src/lib/photoCrop';

describe('photo crop math (#5765)', () => {
  it('accepts a status-bar-style top trim and rejects a full-frame no-op', () => {
    const box = cropBoxFromInsets(2360, 1640, { top: 48, right: 0, bottom: 0, left: 0 });
    expect(box).toEqual({ x: 0, y: 48, width: 2360, height: 1592 });
    expect(isValidCropBox(2360, 1640, box!)).toBe(true);
    expect(normalizeCropBox({ x: 0, y: 0, width: 2360, height: 1640 }, 2360, 1640)).toBeNull();
  });

  it('maps D1 row fields and none_needed decisions', () => {
    expect(
      cropRecordFromPhotoRow({
        crop_x: 10,
        crop_y: 20,
        crop_w: 100,
        crop_h: 80,
        crop_decision: 'cropped',
        crop_reviewed_at: '2026-12-08T00:00:00Z',
      }),
    ).toMatchObject({
      crop: { x: 10, y: 20, width: 100, height: 80 },
      decision: 'cropped',
    });
    expect(cropRecordFromPhotoRow({ crop_decision: 'none_needed' })).toEqual({
      crop: null,
      decision: 'none_needed',
      reviewedAt: null,
    });
  });

  it('keeps src/ and functions/_lib crop helpers aligned', () => {
    const args = { top: 40, left: 0, right: 0, bottom: 0 } as const;
    expect(srcCrop.cropBoxFromInsets(1000, 800, args)).toEqual(cropBoxFromInsets(1000, 800, args));
    expect(srcCrop.effectiveSourceDimensions(1000, 800, { x: 0, y: 40, width: 1000, height: 760 })).toEqual(
      effectiveSourceDimensions(1000, 800, { x: 0, y: 40, width: 1000, height: 760 }),
    );
  });

  it('validates rendition dimensions against the cropped source size', () => {
    const crop = { x: 0, y: 48, width: 2000, height: 1500 };
    const expected = computeRenditionDimensions(2000, 1500, 'medium');
    expect('width' in expected).toBe(true);
    const dims = expected as { width: number; height: number };
    expect(
      validatePersistedRenditionDimensions({
        size: 'medium',
        source_width: 2000,
        source_height: 1500,
        width_px: dims.width,
        height_px: dims.height,
        crop,
        original_width: 2000,
        original_height: 1548,
      }),
    ).toEqual({ ok: true });

    expect(
      validatePersistedRenditionDimensions({
        size: 'medium',
        source_width: 2000,
        source_height: 1548,
        width_px: dims.width,
        height_px: dims.height,
        crop,
        original_width: 2000,
        original_height: 1548,
      }).ok,
    ).toBe(false);
  });

  it('migration 0110 adds crop columns for photos', () => {
    const sql = readFileSync('migrations/0110_photos_crop_5765.sql', 'utf8');
    expect(sql).toContain('ALTER TABLE photos ADD COLUMN crop_x INTEGER');
    expect(sql).toContain('ALTER TABLE photos ADD COLUMN crop_decision TEXT');
    expect(sql).toContain('0110_photos_crop_5765');
  });
});
