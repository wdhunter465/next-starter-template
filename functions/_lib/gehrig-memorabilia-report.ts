// #6156 -- monthly private report of vintage Lou Gehrig memorabilia listings and articles.
// Links and short snippets only: nothing is downloaded, stored or republished, and no rights
// conclusions are made. eBay is excluded by Product Authority decision.

export const REPORT_QUERIES = [
	'vintage Lou Gehrig memorabilia for sale',
	'Lou Gehrig signed autograph auction lot',
	'Lou Gehrig game-used bat jersey auction',
	'Lou Gehrig vintage photograph rare item',
	'Lou Gehrig memorabilia article collector news',
] as const;

const EXCLUDED_HOSTS = ['ebay.com', 'ebay.co.uk'];

export type ReportItem = { title: string; url: string; snippet: string; query: string };

function hostOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
	} catch {
		return '';
	}
}

export function isExcluded(url: string): boolean {
	const h = hostOf(url);
	return !h || EXCLUDED_HOSTS.some((x) => h === x || h.endsWith(`.${x}`));
}

function normalizeUrl(url: string): string {
	try {
		const u = new URL(url);
		u.hash = '';
		return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase();
	} catch {
		return url;
	}
}

export function dedupeItems(items: ReportItem[]): ReportItem[] {
	const seen = new Set<string>();
	const out: ReportItem[] = [];
	for (const it of items) {
		if (isExcluded(it.url)) continue;
		const key = normalizeUrl(it.url);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(it);
	}
	return out;
}

export async function searchBrave(apiKey: string, query: string, fetchFn: typeof fetch = fetch): Promise<ReportItem[]> {
	const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=20&freshness=pm`;
	const res = await fetchFn(url, { headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey } });
	if (!res.ok) throw new Error(`search provider returned ${res.status}`);
	const data: any = await res.json();
	const results: any[] = data?.web?.results ?? [];
	return results
		.filter((r) => typeof r?.url === 'string' && typeof r?.title === 'string')
		.map((r) => ({
			title: String(r.title).slice(0, 200),
			url: String(r.url),
			snippet: String(r.description || '').replace(/<[^>]*>/g, '').slice(0, 300),
			query,
		}));
}

function esc(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function composeReport(items: ReportItem[], monthLabel: string): { subject: string; text: string; html: string } {
	const subject = `Gehrig memorabilia report: ${monthLabel} (${items.length} found)`;
	if (items.length === 0) {
		const msg = 'No new listings or articles were found this month.';
		return { subject, text: `${msg}\n\n- Lou Gehrig Fan Club`, html: `<p>${msg}</p><p>- Lou Gehrig Fan Club</p>` };
	}
	const text =
		`Vintage Lou Gehrig memorabilia: listings and articles found for ${monthLabel}\n\n` +
		items.map((i, n) => `${n + 1}. ${i.title}\n   ${i.url}\n   ${i.snippet}`).join('\n\n') +
		`\n\nLinks only; verify each listing and seller yourself. eBay is excluded.\n- Lou Gehrig Fan Club`;
	const html =
		`<h3>Vintage Lou Gehrig memorabilia: ${esc(monthLabel)}</h3><ol>` +
		items
			.map((i) => `<li><a href="${esc(i.url)}">${esc(i.title)}</a><br/>${esc(i.snippet)}</li>`)
			.join('') +
		`</ol><p>Links only; verify each listing and seller yourself. eBay is excluded.</p><p>- Lou Gehrig Fan Club</p>`;
	return { subject, text, html };
}
