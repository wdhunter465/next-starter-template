// GET /api/admin/photos/list?filter=all|blocked|unprocessed|uncropped&limit=60&offset=0
// Admin-only. Lists photos with their rights state for the block/restore page (#5471),
// the #5766 "Not yet processed" backlog (no processed_at marker), and the #5765 PR2
// crop cleanup backlog (no crop decision and no orphan box).
//
// Deliberately does NOT apply rightsClearedClause(): the public API hides blocked photos,
// and the admin needs to see them to restore one.

import { requireAdmin } from "../../../_lib/auth";
import { requireD1, requireTables, jsonResponse } from "../../../_lib/d1";
import { keyLooksProcessed, lgfcDisplayFilename } from "../../../_lib/content-pipeline-media-key";
import { cropRecordFromPhotoRow } from "../../../_lib/photo-crop";
import { photoMediaUrl } from "../../../_lib/photo-media-url";

const MAX_LIMIT = 100;

type ListFilter = "all" | "blocked" | "unprocessed" | "uncropped";

function parseFilter(raw: string | null): ListFilter {
  if (raw === "blocked" || raw === "unprocessed" || raw === "uncropped") return raw;
  return "all";
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const { request, env } = context;

  const deny = await requireAdmin(request, env);
  if (deny) return deny;

  const d1 = requireD1(env);
  if (!d1.ok) return jsonResponse(d1.body, d1.status);

  const tables = await requireTables(d1.db, ["photos"]);
  if (!tables.ok) return jsonResponse(tables.body, tables.status);

  try {
    const url = new URL(request.url);
    const filter = parseFilter(url.searchParams.get("filter"));
    const limit = Math.min(Math.max(Math.trunc(Number(url.searchParams.get("limit")) || 60), 1), MAX_LIMIT);
    const offset = Math.max(Math.trunc(Number(url.searchParams.get("offset")) || 0), 0);

    // unprocessed: no D1 processed_at (#5766).
    // uncropped: no decision and no orphan box (#5765 review — align with cropRecordFromPhotoRow).
    const where =
      filter === "blocked"
        ? "WHERE rights_status IN ('blocked', 'copyright_restricted')"
        : filter === "unprocessed"
          ? "WHERE processed_at IS NULL"
          : filter === "uncropped"
            ? "WHERE crop_decision IS NULL AND crop_x IS NULL"
            : "";

    const rows = await d1.db
      .prepare(
        `SELECT id, url, title, description, source, is_memorabilia, rights_status,
                publication_eligible, reviewed_by, reviewed_at, rights_notes, created_at,
                source_filename, processed_at, photo_id,
                crop_x, crop_y, crop_w, crop_h, crop_decision, crop_reviewed_at
         FROM photos ${where}
         ORDER BY id DESC
         LIMIT ? OFFSET ?;`,
      )
      .bind(limit, offset)
      .all();

    const count = (await d1.db
      .prepare(`SELECT COUNT(1) AS n FROM photos ${where};`)
      .first()) as { n: number } | null;

    const items = ((rows?.results ?? []) as Array<Record<string, unknown>>).map((row) => {
      const id = Number(row.id);
      const sourceFilename =
        typeof row.source_filename === "string" && row.source_filename.trim()
          ? row.source_filename.trim()
          : null;
      const displayFilename = Number.isFinite(id) && id > 0
        ? lgfcDisplayFilename(id, sourceFilename || `photo-${id}`)
        : null;
      const crop = cropRecordFromPhotoRow(row);
      const media = photoMediaUrl(id);
      return {
        ...row,
        source_filename: sourceFilename,
        display_filename: displayFilename,
        key_looks_processed: keyLooksProcessed(String(row.url || row.photo_id || "")),
        crop: crop.crop,
        crop_decision: crop.decision,
        crop_reviewed_at: crop.reviewedAt,
        // Card thumb may be a cropped ready rendition; crop editor must use the original.
        preview_url: media || row.url,
        original_preview_url: media ? `${media}?original=1` : row.url,
      };
    });

    return jsonResponse(
      { ok: true, filter, limit, offset, total: Number(count?.n ?? 0), items },
      200,
    );
  } catch (err: any) {
    console.error("admin photos list error:", err);
    return jsonResponse({ ok: false, error: "server_error", detail: String(err?.message || err) }, 500);
  }
};
