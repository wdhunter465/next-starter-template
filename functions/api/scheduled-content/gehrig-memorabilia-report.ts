// POST /api/scheduled-content/gehrig-memorabilia-report
// #6156: monthly private email of vintage Gehrig memorabilia listings and articles.
// Bridge-token auth (same model as publish-due). Does nothing unless both secrets are set:
//   GEHRIG_REPORT_TO (recipient) and GEHRIG_REPORT_SEARCH_API_KEY (search provider key).

import { requireScheduledContentBridge } from '../../_lib/scheduled-content-auth';
import { sendPrivateReportEmail } from '../../_lib/email';
import { REPORT_QUERIES, composeReport, dedupeItems, searchBrave, type ReportItem } from '../../_lib/gehrig-memorabilia-report';

function json(data: any, status: number): Response {
	return new Response(JSON.stringify(data, null, 2), { status, headers: { 'Content-Type': 'application/json' } });
}

export const onRequestPost = async (context: any): Promise<Response> => {
	const { request, env } = context;
	const auth = requireScheduledContentBridge(request, env);
	if (!auth.ok) return auth.response;

	const to = String(env?.GEHRIG_REPORT_TO || '').trim();
	const key = String(env?.GEHRIG_REPORT_SEARCH_API_KEY || '').trim();
	if (!to || !key) {
		return json({ ok: true, skipped: true, reason: 'GEHRIG_REPORT_TO or GEHRIG_REPORT_SEARCH_API_KEY not configured' }, 200);
	}

	const all: ReportItem[] = [];
	const errors: string[] = [];
	for (const q of REPORT_QUERIES) {
		try {
			all.push(...(await searchBrave(key, q)));
		} catch (e: any) {
			errors.push(String(e?.message || e).slice(0, 200));
		}
	}
	if (errors.length === REPORT_QUERIES.length) {
		return json({ ok: false, error: 'All searches failed.', errors }, 502);
	}

	const items = dedupeItems(all).slice(0, 40);
	const monthLabel = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'America/New_York' });
	const { subject, text, html } = composeReport(items, monthLabel);
	const mail = await sendPrivateReportEmail({ env, toEmail: to, subject, text, html });

	// The recipient address is never echoed back.
	return json({ ok: mail.sent, found: items.length, searchErrors: errors.length, email: { sent: mail.sent, provider: mail.provider, error: mail.error } }, mail.sent ? 200 : 502);
};
