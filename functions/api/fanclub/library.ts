import { requireMember } from '../../_lib/session';
import { jsonResponse, requireTables } from '../../_lib/d1';
import {
  countPublishedInventoryForSection,
  fetchLibraryArticleBundle,
  fetchLibraryDeepLinkStory,
  fetchLibraryInventoryPage,
  LIBRARY_SECTION,
  tableExists,
} from '../../_lib/content-inventory-public';

const PAGE_SIZE = 20;

function parsePage(raw: string | null): number {
  const n = Number(raw || '1');
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
}

function parseStoryId(raw: string | null): number | null {
  if (!raw || !String(raw).trim()) return null;
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.trunc(n);
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const auth = await requireMember(context);
  if (!auth.ok) {
    return new Response(JSON.stringify(auth.body), {
      status: auth.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const tables = await requireTables(auth.db, ['content_inventory']);
    if (!tables.ok) return jsonResponse(tables.body, tables.status);

    const url = new URL(context.request.url);
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const page = parsePage(url.searchParams.get('page'));
    const articleId = parseStoryId(url.searchParams.get('id'));
    const storyId = parseStoryId(url.searchParams.get('story'));
    const offset = (page - 1) * PAGE_SIZE;

    if (articleId) {
      const bundle = await fetchLibraryArticleBundle(auth.db, articleId, {
        request: context.request,
        publicB2BaseUrl: context.env?.PUBLIC_B2_BASE_URL,
        env: context.env,
      });
      return new Response(
        JSON.stringify(
          {
            ok: true,
            story: bundle.story,
            previous: bundle.previous,
            next: bundle.next,
            not_found: !bundle.story,
          },
          null,
          2,
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    const inventoryEligibleTotal = await countPublishedInventoryForSection(auth.db, LIBRARY_SECTION);
    const deepLinkStory =
      storyId && !q ? await fetchLibraryDeepLinkStory(auth.db, storyId, context.env) : null;

    if (inventoryEligibleTotal > 0) {
      const { items, total } = await fetchLibraryInventoryPage(auth.db, {
        q,
        limit: PAGE_SIZE,
        offset,
        env: context.env,
      });

      const mergedItems =
        deepLinkStory && page === 1
          ? [deepLinkStory, ...items.filter((item) => item.id !== deepLinkStory.id)]
          : items;

      return new Response(
        JSON.stringify(
          {
            ok: true,
            items: mergedItems,
            page,
            page_size: PAGE_SIZE,
            total,
            story: deepLinkStory,
          },
          null,
          2,
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (!(await tableExists(auth.db, 'library_entries'))) {
      return new Response(
        JSON.stringify(
          { ok: true, items: deepLinkStory ? [deepLinkStory] : [], page, page_size: PAGE_SIZE, total: deepLinkStory ? 1 : 0, story: deepLinkStory },
          null,
          2,
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    const legacyWhere: string[] = [];
    const legacyArgs: any[] = [];
    if (q) {
      legacyWhere.push("(lower(COALESCE(title,'')) LIKE ? OR lower(COALESCE(content,'')) LIKE ?)");
      const like = `%${q}%`;
      legacyArgs.push(like, like);
    }
    const legacyWhereSql = legacyWhere.length ? `WHERE ${legacyWhere.join(' AND ')}` : '';

    const legacyCountRow = await auth.db
      .prepare(`SELECT COUNT(1) AS n FROM library_entries ${legacyWhereSql}`)
      .bind(...legacyArgs)
      .first();
    const legacyTotal = Number((legacyCountRow as any)?.n ?? 0) || 0;

    const legacyRows = await auth.db
      .prepare(
        `SELECT id, title, content, created_at
         FROM library_entries
         ${legacyWhereSql}
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...legacyArgs, PAGE_SIZE, offset)
      .all();

    const items = (legacyRows.results || []).map((row: any) => ({
      id: row.id,
      year: row.created_at ? Number(String(row.created_at).slice(0, 4)) || null : null,
      author: null,
      title: row.title || null,
      description: row.content ? String(row.content).slice(0, 100) : null,
      url: null,
      content: row.content || null,
    }));

    return new Response(
      JSON.stringify({ ok: true, items, page, page_size: PAGE_SIZE, total: legacyTotal }, null, 2),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ ok: false, error: String(err?.message || err) }, null, 2), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
