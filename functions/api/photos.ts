import { normalizePhotoUrl } from '../_lib/photo-url';
import { photoMediaUrl } from "../_lib/photo-media-url";
import { rightsClearedClause } from '../_lib/rights-hold';
import { isUseDecisionShadowEnabled, masterPermittedIds, shadowCompare } from '../_lib/use-decision-shadow';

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
          surface: 'photos',
          assetKind: 'photo',
          assetId: Number(id),
          channel: 'website',
          legacyAnswer: 'permit',
        });
      }
      const held = await env?.DB?.prepare(PHOTO_HELD_BACK_SQL)?.all();
      for (const row of held?.results || []) {
        await shadowCompare({
          db: env?.DB,
          env,
          surface: 'photos',
          assetKind: 'photo',
          assetId: Number(row.id),
          channel: 'website',
          legacyAnswer: 'deny',
        });
      }
    } catch {
      /* shadow failures never reach the caller */
    }
  };
  try {
    if (typeof context?.waitUntil === 'function') context.waitUntil(run());
  } catch {
    /* the list response is already built */
  }
}

function parseLimit(raw: string | null): number {
  const n = Number(raw || '20');
  if (!Number.isFinite(n)) return 20;
  return Math.max(1, Math.min(100, Math.floor(n)));
}

function parseOffset(raw: string | null): number {
  const n = Number(raw || '0');
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const { env, request } = context;

  try {
    const url = new URL(request.url);
    const limit = parseLimit(url.searchParams.get('limit'));
    const offset = parseOffset(url.searchParams.get('offset'));
    const memorabilia = url.searchParams.get('memorabilia');

    let sql = 'SELECT id, photo_id, url, is_memorabilia, title, description, tags, created_at FROM photos';
    const where: string[] = [rightsClearedClause()];
    const args: any[] = [];

    if (memorabilia === '1') {
      where.push('is_memorabilia = 1');
    }

    if (where.length) {
      sql += ` WHERE ${where.join(' AND ')}`;
    }

    sql += ' ORDER BY id DESC LIMIT ? OFFSET ?';
    args.push(limit, offset);

    const rows = await env.DB.prepare(sql).bind(...args).all();
    const legacyRows = rows.results || [];
    const livePermitted = await masterPermittedIds({ db: env.DB, env, assetKind: 'photo', ids: legacyRows.map((r: any) => Number(r?.id)), channel: 'website' });
    const items = legacyRows.filter((row: any) => livePermitted.has(Number(row?.id))).map((row: any) => ({
      ...row,
      url: photoMediaUrl(row?.id) ?? normalizePhotoUrl({ rawUrl: row?.url, request, publicB2BaseUrl: env.PUBLIC_B2_BASE_URL }),
    }));

    const body = { ok: true, items, limit, offset };
    const response = new Response(JSON.stringify(body, null, 2), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    schedulePhotoShadow(
      context,
      items.map((item: any) => Number(item.id)).filter((id: number) => Number.isInteger(id) && id > 0),
    );
    return response;
  } catch (err: any) {
    return new Response(JSON.stringify({ ok: false, error: String(err?.message || err) }, null, 2), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
