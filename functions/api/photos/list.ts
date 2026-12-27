import { normalizePhotoUrl } from "../../_lib/photo-url";
import { photoMediaUrl } from "../../_lib/photo-media-url";
import { rightsClearedClause } from "../../_lib/rights-hold";
import { isUseDecisionShadowEnabled, masterPermittedIds, shadowCompare } from "../../_lib/use-decision-shadow";

const PHOTO_HELD_BACK_SQL =
  "SELECT id FROM photos WHERE COALESCE(rights_status, 'unreviewed') IN ('blocked', 'copyright_restricted') ORDER BY id DESC LIMIT 20";

function schedulePhotoShadow(context: any, permittedIds: number[]) {
  if (!isUseDecisionShadowEnabled(context?.env)) return;
  const run = async () => {
    try {
      const env = context?.env;
      for (const id of permittedIds) {
        await shadowCompare({
          db: env?.DB,
          env,
          surface: "photos/list",
          assetKind: "photo",
          assetId: Number(id),
          channel: "website",
          legacyAnswer: "permit",
        });
      }
      const held = await env?.DB?.prepare(PHOTO_HELD_BACK_SQL)?.all();
      for (const row of held?.results || []) {
        await shadowCompare({
          db: env?.DB,
          env,
          surface: "photos/list",
          assetKind: "photo",
          assetId: Number(row.id),
          channel: "website",
          legacyAnswer: "deny",
        });
      }
    } catch {
      /* shadow failures never reach the caller */
    }
  };
  try {
    if (typeof context?.waitUntil === "function") context.waitUntil(run());
  } catch {
    /* the list response is already built */
  }
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const { env, request } = context;

  try {
    const url = new URL(request.url);
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || "20")));
    const offset = Math.max(0, Number(url.searchParams.get("offset") || "0"));
    const memorabilia = url.searchParams.get("memorabilia");

    let sql = "SELECT id, url, is_memorabilia, description, created_at FROM photos";
    const args: any[] = [];
    const where: string[] = [rightsClearedClause()];

    if (memorabilia === "1") {
      where.push("is_memorabilia = 1");
    }

    sql += ` WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ? OFFSET ?;`;
    args.push(limit, offset);

    const rows = await env.DB.prepare(sql).bind(...args).all();
    const legacyRows = rows.results ?? [];
    const livePermitted = await masterPermittedIds({ db: env.DB, env, assetKind: "photo", ids: legacyRows.map((r: any) => Number(r?.id)), channel: "website" });
    const normalizedItems = legacyRows.filter((row: any) => livePermitted.has(Number(row?.id))).map((row: any) => ({
      ...row,
      url: photoMediaUrl(row?.id) ?? normalizePhotoUrl({ rawUrl: row?.url, request, publicB2BaseUrl: env.PUBLIC_B2_BASE_URL }),
    }));

    const response = new Response(
      JSON.stringify({ ok: true, items: normalizedItems, limit, offset }, null, 2),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
    schedulePhotoShadow(
      context,
      normalizedItems.map((item: any) => Number(item.id)).filter((id: number) => Number.isInteger(id) && id > 0),
    );
    return response;
  } catch (err: any) {
    return new Response(
      JSON.stringify({ ok: false, error: String(err?.message ?? err) }, null, 2),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
};
