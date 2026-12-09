// GET /api/admin/photos/list?filter=all|blocked|unprocessed&limit=60&offset=0
// Admin-only. Lists photos with their rights state for the block/restore page (#5471)
// and the #5766 "Not yet processed" backlog (no processed_at marker).
//
// Deliberately does NOT apply rightsClearedClause(): the public API hides blocked photos,
// and the admin needs to see them to restore one.

import { requireAdmin } from "../../../_lib/auth";
import { requireD1, requireTables, jsonResponse } from "../../../_lib/d1";
import { keyLooksProcessed, lgfcDisplayFilename } from "../../../_lib/content-pipeline-media-key";
import { photoMediaUrl } from "../../../_lib/photo-media-url";

const MAX_LIMIT = 100;

type ListFilter = "all" | "blocked" | "unprocessed";

function parseFilter(raw: string | null): ListFilter {
  if (raw === "blocked" || raw === "unprocessed") return raw;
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

    // unprocessed: no D1 processed_at. Backfill (#5766 migration) sets the marker for
    // already-prefixed keys; new utilities set it when they write LGFC_ names.
    const where =
      filter === "blocked"
        ? "WHERE rights_status IN ('blocked', 'copyright_restricted')"
        : filter === "unprocessed"
          ? "WHERE processed_at IS NULL"
          : "";

    const rows = await d1.db
      .prepare(
        `SELECT id, url, title, description, source, is_memorabilia, rights_status,
                publication_eligible, reviewed_by, reviewed_at, rights_notes, created_at,
                source_filename, processed_at, photo_id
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
      return {
        ...row,
        source_filename: sourceFilename,
        display_filename: displayFilename,
        key_looks_processed: keyLooksProcessed(String(row.url || row.photo_id || "")),
        // Preview via Cloudflare photo-media (#5765 / #5766): never hand the admin a raw B2 URL.
        preview_url: photoMediaUrl(id) || row.url,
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
