import { describe, expect, it, vi } from 'vitest';
import { composeReport, dedupeItems, isExcluded, searchBrave } from '../functions/_lib/gehrig-memorabilia-report';
import { onRequestPost } from '../functions/api/scheduled-content/gehrig-memorabilia-report';

const item = (url: string, title = 't') => ({ title, url, snippet: 's', query: 'q' });

describe('gehrig memorabilia report (#6156)', () => {
	it('excludes eBay and dedupes by normalized URL', () => {
		expect(isExcluded('https://www.ebay.com/itm/1')).toBe(true);
		const out = dedupeItems([item('https://www.a.com/x/'), item('https://a.com/x#f'), item('https://ebay.com/y'), item('https://b.com/z')]);
		expect(out.map((i) => i.url)).toEqual(['https://www.a.com/x/', 'https://b.com/z']);
	});

	it('escapes HTML and handles empty results', () => {
		expect(composeReport([item('https://a.com', '<b>x</b>')], 'May 2027').html).toContain('&lt;b&gt;x&lt;/b&gt;');
		expect(composeReport([], 'May 2027').text).toContain('No new listings');
	});

	it('parses provider results and throws on error status', async () => {
		const ok = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ web: { results: [{ title: 'T', url: 'https://a.com', description: '<i>d</i>' }] } }) });
		expect((await searchBrave('k', 'q', ok as any))[0].snippet).toBe('d');
		const bad = vi.fn().mockResolvedValue({ ok: false, status: 429 });
		await expect(searchBrave('k', 'q', bad as any)).rejects.toThrow('429');
	});

	it('rejects bad auth and no-ops when unconfigured', async () => {
		const req = (t?: string) => new Request('https://x/api', { method: 'POST', headers: t ? { Authorization: `Bearer ${t}` } : {} });
		expect((await onRequestPost({ request: req(), env: { SCHEDULED_CONTENT_BRIDGE_TOKEN: 'a' } })).status).toBe(401);
		expect((await onRequestPost({ request: req('b'), env: { SCHEDULED_CONTENT_BRIDGE_TOKEN: 'a' } })).status).toBe(401);
		const res = await onRequestPost({ request: req('a'), env: { SCHEDULED_CONTENT_BRIDGE_TOKEN: 'a' } });
		expect(res.status).toBe(200);
		expect((await res.json()).skipped).toBe(true);
	});
});
