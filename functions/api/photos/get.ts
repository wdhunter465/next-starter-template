import { normalizePhotoUrl } from "../../_lib/photo-url";
import { photoMediaUrl } from "../../_lib/photo-media-url";
import { rightsClearedClause } from "../../_lib/rights-hold";
import { isUseDecisionShadowEnabled, masterPermittedIds, shadowCompare } from "../../_lib/use-decision-shadow";

function photoHeldBack(status: unknown): boolean {
  const value = status == null || status === "" ? "unreviewed" : String(status);
  return value === "blocked" || value === "copyright_restricted";
}

function schedulePhotoShadow(context: any, photoId: number, legacyAnswer: "permit" | "deny") {
  if (!isUseDecisionShadowEnabled(context?.env)) return;
  const run = async () => {
    try {
      await shadowCompare({
        db: context?.env?.DB,
        env: context?.env,
        surface: "photos/get",
        assetKind: "photo",
        assetId: photoId,
        channel: "website",
        legacyAnswer,
      });
    } catch {
      /* shadow failures never reach the caller */
    }
  };
  try {
    if (typeof context?.waitUntil === "function") context.waitUntil(run());
  } catch {
    /* the get response is already built */
  }
}

function scheduleHeldBackShadow(context: any, photoId: number) {
  if (!isUseDecisionShadowEnabled(context?.env)) return;
  const run = async () => {
    try {
      const row = await context?.env?.DB?.prepare("SELECT id, rights_status FROM photos WHERE id = ? LIMIT 1")
        ?.bind(photoId)
        ?.first();
      if (row && photoHeldBack(row.rights_status)) {
        await shadowCompare({
          db: context?.env?.DB,
          env: context?.env,
          surface: "photos/get",
          assetKind: "photo",
          assetId: photoId,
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
    /* the get response is already built */
  }
}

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
      const response = new Response(JSON.stringify({ ok: false, error: "Not found" }, null, 2), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
      scheduleHeldBackShadow(context, id);
      return response;
    }

    const livePermitted = await masterPermittedIds({ db: env.DB, env, assetKind: "photo", ids: [Number(row.id)], channel: "website" });
    if (!livePermitted.has(Number(row.id))) {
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
    const response = new Response(JSON.stringify(body, null, 2), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    schedulePhotoShadow(context, Number(row.id), "permit");
    return response;
  } catch (err: any) {
    return new Response(JSON.stringify({ ok: false, error: String(err?.message ?? err) }, null, 2), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
