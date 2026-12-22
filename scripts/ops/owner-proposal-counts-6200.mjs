#!/usr/bin/env node
// Development owner-proposal counts (#6289, for #6200). Read only.
//
// Runs the three fixed SELECTs from content-owner-proposal-5818.mjs against the Development
// D1 database with wrangler, builds the proposal in memory, and prints COUNTS ONLY as Markdown:
// the summary numbers and owners per proposed kind. No owner names and no record ids are printed.
// Production is refused. Nothing is written.
//
// Usage (runner, with the Cloudflare token in the environment):
//   node scripts/ops/owner-proposal-counts-6200.mjs --db lgfc-litedev --env preview

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { EXPORT_QUERIES, buildProposal } from '../migrations/content-owner-proposal-5818.mjs';

export const DEVELOPMENT_DB = 'lgfc-litedev';

/** Counts-only Markdown for a proposal. Exported for tests. */
export function summarise(proposal) {
	const byKind = new Map();
	for (const owner of proposal.owners) {
		const entry = byKind.get(owner.proposed_owner_kind) ?? { owners: 0, records: 0 };
		entry.owners += 1;
		entry.records += owner.record_count;
		byKind.set(owner.proposed_owner_kind, entry);
	}
	const s = proposal.summary;
	const lines = [
		'| Measure | Count |',
		'| --- | ---: |',
		`| Records scanned | ${s.records_scanned} |`,
		`| Records with owner text | ${s.records_with_owner_text} |`,
		`| Records with no owner text (unknown) | ${s.records_unknown} |`,
		`| Proposed owners | ${s.proposed_owners} |`,
		`| Owners with collapsed spellings | ${s.owners_with_collapsed_spellings} |`,
		`| Records naming more than one owner | ${s.multi_owner_records} |`,
		'',
		'| Proposed owner kind | Owners | Record links |',
		'| --- | ---: | ---: |',
	];
	for (const [kind, v] of [...byKind.entries()].sort((a, b) => b[1].owners - a[1].owners || (a[0] < b[0] ? -1 : 1))) {
		lines.push(`| ${kind} | ${v.owners} | ${v.records} |`);
	}
	return lines.join('\n') + '\n';
}

function query(db, envName, sql) {
	const args = ['wrangler', 'd1', 'execute', db, '--remote', '--yes', '--json', '--command', sql];
	if (envName) args.push('--env', envName);
	const out = execFileSync('npx', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
	const parsed = JSON.parse(out.slice(out.indexOf('[')));
	return parsed.flatMap((block) => block.results ?? []);
}

export function parseArgs(argv) {
	const args = { db: null, env: null };
	for (let i = 0; i < argv.length; i += 1) {
		if (argv[i] === '--db') args.db = argv[++i];
		else if (argv[i] === '--env') args.env = argv[++i];
		else throw new Error(`Unknown argument: ${argv[i]}`);
	}
	if (args.db !== DEVELOPMENT_DB) throw new Error(`Only --db ${DEVELOPMENT_DB} is supported. Production is refused.`);
	return args;
}

function main(argv) {
	const args = parseArgs(argv);
	const exportData = Object.fromEntries(Object.entries(EXPORT_QUERIES).map(([key, sql]) => [key, query(args.db, args.env, sql)]));
	process.stdout.write(summarise(buildProposal(exportData)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
	try {
		main(process.argv.slice(2));
	} catch (error) {
		process.stderr.write(`${error.message}\n`);
		process.exit(1);
	}
}
