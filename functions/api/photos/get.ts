import { normalizePhotoUrl } from "../../_lib/photo-url";
import { photoMediaUrl } from "../../_lib/photo-media-url";
import { rightsClearedClause } from "../../_lib/rights-hold";

export const onRequestGet = async (context: any): Promise<Response> => {
  const { env, params, request } = context;

  try {
    const url = new URL(request.url);
    const paramsId = Number((params as any)?.id);
    const queryId = Number(url.searchParams.get("id"));
    const id = !Number.isNaN(paramsId) && paramsId > 0 ? paramsId : queryId;
    if (!id || Number.isNaN(id)) {
      return new Response(JSON.stringify({ ok: false, error: "Invalid id" }, null, 2), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const row = await env.DB.prepare(
      `SELECT id, url, is_memorabilia, description, title, source, created_at FROM photos WHERE id = ? AND ${rightsClearedClause()} LIMIT 1;`
    )
      .bind(id)
      .first();

    if (!row) {
      return new Response(JSON.stringify({ ok: false, error: "Not found" }, null, 2), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const item = {
      ...row,
      url: photoMediaUrl(row.id) ?? normalizePhotoUrl({ rawUrl: row.url, request, publicB2BaseUrl: env.PUBLIC_B2_BASE_URL }),
    };

    const body = { ok: true, item };
    return new Response(JSON.stringify(body, null, 2), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ ok: false, error: String(err?.message ?? err) }, null, 2), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
