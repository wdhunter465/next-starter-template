const PR_CAP = 30;
const ISSUE_CAP = 30;

export const MAX_ATTEMPTS = 4;
export const BACKOFF_MS = [5000, 15000, 45000];
export const MAX_WAIT_MS = 60000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isoDate(date) {
	return date.toISOString().slice(0, 10);
}

function isRateLimited(status, headers, body) {
	if (status === 429) return true;
	if (status !== 403) return false;
	if (headers.get('retry-after') || headers.get('x-ratelimit-remaining') === '0') return true;
	return /rate limit/i.test(body);
}

export function retryWaitMs(headers, attempt, nowMs = Date.now()) {
	let wait;
	const retryAfter = Number(headers.get('retry-after'));
	const reset = Number(headers.get('x-ratelimit-reset'));
	if (Number.isFinite(retryAfter) && retryAfter > 0) {
		wait = retryAfter * 1000;
	} else if (Number.isFinite(reset) && reset > 0) {
		wait = reset * 1000 - nowMs;
	}
	if (!(wait > 0)) {
		wait = BACKOFF_MS[Math.min(attempt - 1, BACKOFF_MS.length - 1)];
	}
	return Math.min(wait, MAX_WAIT_MS);
}

export async function githubJson(url, token, { fetchImpl = fetch, sleep = defaultSleep } = {}) {
	for (let attempt = 1; ; attempt += 1) {
		const response = await fetchImpl(url, {
			headers: {
				Accept: 'application/vnd.github+json',
				Authorization: `Bearer ${token}`,
				'X-GitHub-Api-Version': '2022-11-28',
				'User-Agent': 'lgfc-advisory-dashboard',
			},
		});
		if (response.ok) {
			return response.json();
		}
		const body = await response.text();
		if (attempt < MAX_ATTEMPTS && isRateLimited(response.status, response.headers, body)) {
			await sleep(retryWaitMs(response.headers, attempt));
			continue;
		}
		throw new Error(`GitHub ${response.status} for ${url}: ${body.slice(0, 180)}`);
	}
}

async function searchUpdated(repository, token, qualifier, since, options) {
	const query = encodeURIComponent(`repo:${repository} ${qualifier} updated:>=${since}`);
	const url = `https://api.github.com/search/issues?q=${query}&sort=updated&order=desc&per_page=${PR_CAP}`;
	return githubJson(url, token, options);
}

export async function collectAdvisories({
	token,
	repository,
	now = new Date(),
	lookbackDays = 30,
	fetchImpl,
	sleep,
}) {
	const options = { fetchImpl, sleep };
	const since = isoDate(new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000));
	const [pullSearch, issueSearch] = await Promise.all([
		searchUpdated(repository, token, 'is:pr', since, options),
		searchUpdated(repository, token, 'is:issue', since, options),
	]);

	const [owner, repo] = repository.split('/');
	const comments = [];
	const checks = [];
	const notes = [];

	if (pullSearch.total_count > PR_CAP) {
		notes.push(`Pull request scan capped at the ${PR_CAP} most recently updated in the window.`);
	}
	if (issueSearch.total_count > ISSUE_CAP) {
		notes.push(`Issue scan capped at the ${ISSUE_CAP} most recently updated in the window.`);
	}

	for (const item of pullSearch.items || []) {
		const commentPage = await githubJson(
			`https://api.github.com/repos/${owner}/${repo}/issues/${item.number}/comments?since=${since}T00:00:00Z&per_page=100`,
			token,
			options,
		);
		for (const comment of commentPage) {
			comments.push({
				body: comment.body,
				url: comment.html_url,
				createdAt: comment.created_at,
				prNumber: item.number,
			});
		}

		const pull = await githubJson(
			`https://api.github.com/repos/${owner}/${repo}/pulls/${item.number}`,
			token,
			options,
		);
		const sha = pull.head && pull.head.sha;
		if (!sha) continue;
		const runPage = await githubJson(
			`https://api.github.com/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100`,
			token,
			options,
		);
		for (const run of runPage.check_runs || []) {
			checks.push({
				name: run.name,
				conclusion: run.conclusion,
				completedAt: run.completed_at,
				url: run.html_url,
				prNumber: item.number,
			});
		}
	}

	const issues = [];
	for (const item of issueSearch.items || []) {
		if (item.pull_request) continue;
		const commentPage = await githubJson(
			`https://api.github.com/repos/${owner}/${repo}/issues/${item.number}/comments?since=${since}T00:00:00Z&per_page=100`,
			token,
			options,
		);
		issues.push({
			number: item.number,
			title: item.title,
			body: item.body,
			comments: commentPage.map((comment) => ({ body: comment.body })),
		});
	}

	return { comments, checks, issues, note: notes.join(' ') };
}
