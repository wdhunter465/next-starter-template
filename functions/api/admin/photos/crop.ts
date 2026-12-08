// POST /api/admin/photos/crop
// #5765 PR2: save, clear, or mark none_needed for a per-photo crop box.
// Body: {
//   id,
//   decision: 'cropped' | 'none_needed' | null (null clears),
//   crop?: { x, y, width, height } OR insets?: { top, right, bottom, left },
//   source_width, source_height  // original pixel size (from browser naturalWidth/Height)
// }
// Original B2 object is never modified.

import { requireAdmin } from "../../../_lib/auth";
import { requireD1, requireTables, jsonResponse } from "../../../_lib/d1";
import {
  cropBoxFromInsets,
  cropRecordFromPhotoRow,
  isValidCropBox,
  normalizeCropBox,
  parseCropDecision,
  type PhotoCropBox,
} from "../../../_lib/photo-crop";

export const onRequestPost = async (context: any): Promise<Response> => {
  const { request, env } = context;

  const deny = await requireAdmin(request, env);
  if (deny) return deny;

  const d1 = requireD1(env);
  if (!d1.ok) return jsonResponse(d1.body, d1.status);

  const tables = await requireTables(d1.db, ["photos"]);
  if (!tables.ok) return jsonResponse(tables.body, tables.status);

  try {
    const body = await request.json().catch(() => null);
    const id = Number(body?.id);
    if (!Number.isFinite(id) || id <= 0) {
      return jsonResponse({ ok: false, error: "invalid_id" }, 400);
    }

    const existing = await d1.db
      .prepare(
        `SELECT id, crop_x, crop_y, crop_w, crop_h, crop_decision, crop_reviewed_at
         FROM photos WHERE id = ? LIMIT 1;`,
      )
      .bind(id)
      .first();
    if (!existing) {
      return jsonResponse({ ok: false, error: "not_found" }, 404);
    }

    // Explicit clear: decision null / "clear"
    const rawDecision = body?.decision;
    if (rawDecision === null || rawDecision === "clear") {
      await d1.db
        .prepare(
          `UPDATE photos
           SET crop_x = NULL, crop_y = NULL, crop_w = NULL, crop_h = NULL,
               crop_decision = NULL, crop_reviewed_at = NULL
           WHERE id = ?;`,
        )
        .bind(id)
        .run();
      return jsonResponse({ ok: true, id, crop: null, decision: null, reviewed_at: null }, 200);
    }

    const decision = parseCropDecision(rawDecision);
    if (!decision) {
      return jsonResponse({ ok: false, error: "invalid_decision" }, 400);
    }

    const sourceWidth = Math.trunc(Number(body?.source_width));
    const sourceHeight = Math.trunc(Number(body?.source_height));
    if (!(sourceWidth > 0 && sourceHeight > 0)) {
      return jsonResponse({ ok: false, error: "invalid_source_dimensions" }, 400);
    }

    let crop: PhotoCropBox | null = null;
    if (decision === "cropped") {
      if (body?.insets && typeof body.insets === "object") {
        crop = cropBoxFromInsets(sourceWidth, sourceHeight, body.insets);
      } else {
        crop = normalizeCropBox(body?.crop ?? body, sourceWidth, sourceHeight);
      }
      if (!crop || !isValidCropBox(sourceWidth, sourceHeight, crop)) {
        return jsonResponse({ ok: false, error: "invalid_crop_box" }, 400);
      }
    }

    const reviewedAt = new Date().toISOString();
    await d1.db
      .prepare(
        `UPDATE photos
         SET crop_x = ?, crop_y = ?, crop_w = ?, crop_h = ?,
             crop_decision = ?, crop_reviewed_at = ?
         WHERE id = ?;`,
      )
      .bind(
        decision === "cropped" && crop ? crop.x : null,
        decision === "cropped" && crop ? crop.y : null,
        decision === "cropped" && crop ? crop.width : null,
        decision === "cropped" && crop ? crop.height : null,
        decision,
        reviewedAt,
        id,
      )
      .run();

    const record = cropRecordFromPhotoRow({
      crop_x: crop?.x ?? null,
      crop_y: crop?.y ?? null,
      crop_w: crop?.width ?? null,
      crop_h: crop?.height ?? null,
      crop_decision: decision,
      crop_reviewed_at: reviewedAt,
    });

    return jsonResponse(
      {
        ok: true,
        id,
        crop: record.crop,
        decision: record.decision,
        reviewed_at: record.reviewedAt,
        source_width: sourceWidth,
        source_height: sourceHeight,
      },
      200,
    );
  } catch (err: any) {
    console.error("admin photos crop error:", err);
    return jsonResponse({ ok: false, error: "server_error", detail: String(err?.message || err) }, 500);
  }
};
