import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Rogue-decision detector, ratchet mode (#6206 / #5786 phase 3.5).
// Every place in functions/ and scripts/ that decides permit or deny today is listed in the
// allow-list with a per-term count. A new site, or a higher count, fails. The list can only shrink.

const ROOTS = ['functions', 'scripts'];
const CODE_EXT = /\.(ts|tsx|js|mjs|cjs|sh|sql|py)$/;
const ALLOWLIST_PATH = 'tests/fixtures/rogue-decision-allowlist-5786.json';

export const DECISION_TERMS = [
	'rightsClearedClause',
	'permissionGateWhere',
	'passesPermissionGate',
	'final_status',
	'permitted_website',
	'permitted_social',
	'social_excluded_source_terms',
];

function walk(dir, out) {
	for (const name of readdirSync(dir)) {
		if (name === 'node_modules') continue;
		const p = join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else if (CODE_EXT.test(name)) out.push(p);
	}
	return out;
}

export function countTerms(text) {
	const counts = {};
	for (const term of DECISION_TERMS) {
		const n = text.split(term).length - 1;
		if (n > 0) counts[term] = n;
	}
	return counts;
}

export function scanSites(files, read, exempt) {
	const sites = {};
	for (const file of files) {
		if (exempt.includes(file)) continue;
		const counts = countTerms(read(file));
		if (Object.keys(counts).length) sites[file] = counts;
	}
	return sites;
}

export function compareToAllowlist(current, allowed) {
	const added = [];
	const stale = [];
	for (const [file, counts] of Object.entries(current)) {
		for (const [term, n] of Object.entries(counts)) {
			const max = allowed[file]?.[term] ?? 0;
			if (n > max) added.push(`${file}: ${term} x${n} (allowed ${max})`);
		}
	}
	for (const [file, counts] of Object.entries(allowed)) {
		for (const [term, max] of Object.entries(counts)) {
			const n = current[file]?.[term] ?? 0;
			if (n < max) stale.push(`${file}: ${term} x${n} (listed ${max})`);
		}
	}
	return { added, stale };
}

function repoFiles() {
	return ROOTS.flatMap((r) => walk(r, [])).map((p) => relative('.', p).split('\\').join('/'));
}

const allowlist = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'));

describe('rogue-decision detector, ratchet mode (#6206 / #5786)', () => {
	it('finds no permit/deny decision site outside the allow-list', () => {
		const current = scanSites(repoFiles(), (f) => readFileSync(f, 'utf8'), allowlist.master);
		const { added } = compareToAllowlist(current, allowlist.sites);
		expect(
			added,
			`New permit/deny decision code found. Do not add a decision site: call resolveContentUseDecision ` +
				`(functions/_lib/content-use-decision.ts) instead (#5786).\n${added.join('\n')}`,
		).toEqual([]);
	});

	it('keeps the allow-list shrinking: a removed site must be removed from the list', () => {
		const current = scanSites(repoFiles(), (f) => readFileSync(f, 'utf8'), allowlist.master);
		const { stale } = compareToAllowlist(current, allowlist.sites);
		expect(
			stale,
			`Decision sites were removed. Lower or delete these entries in ${ALLOWLIST_PATH} so the list only shrinks.\n${stale.join('\n')}`,
		).toEqual([]);
	});

	it('fails when a new decision site is added', () => {
		const allowed = { 'functions/api/photos.ts': { rightsClearedClause: 1 } };
		const files = {
			'functions/api/photos.ts': 'const w = rightsClearedClause(a);',
			'functions/api/new-surface.ts': 'if (row.permitted_social) return ok();',
		};
		const current = scanSites(Object.keys(files), (f) => files[f], []);
		const { added } = compareToAllowlist(current, allowed);
		expect(added).toEqual(['functions/api/new-surface.ts: permitted_social x1 (allowed 0)']);
	});

	it('fails when an allowed file gains another use of a decision term', () => {
		const allowed = { 'functions/api/photos.ts': { final_status: 1 } };
		const files = { 'functions/api/photos.ts': "a.final_status = 'x'; b.final_status = 'y';" };
		const { added } = compareToAllowlist(scanSites(Object.keys(files), (f) => files[f], []), allowed);
		expect(added).toEqual(['functions/api/photos.ts: final_status x2 (allowed 1)']);
	});

	it('does not count the master resolver as a rogue site', () => {
		const files = { 'functions/_lib/content-use-decision.ts': 'permitted_website permitted_social' };
		const current = scanSites(Object.keys(files), (f) => files[f], allowlist.master);
		expect(current).toEqual({});
	});
});
