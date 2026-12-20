#!/usr/bin/env node
// Owner proposal list (#6200, #5818 phase 2.2). Read-only.
//
// Groups the existing owner text into proposed owners for an admin to confirm:
//   content_items.source_owner
//   rights_evidence.rights_holder (by content_item_id)
//   photos.rights_notes JSON field rights_holder
//
// Usage:
//   node scripts/migrations/content-owner-proposal-5818.mjs --input export.json [--format json|csv]
//   node scripts/migrations/content-owner-proposal-5818.mjs --target development [--format json|csv]
//   node scripts/migrations/content-owner-proposal-5818.mjs --print-sql
//
// The export is a JSON object { content_items, rights_evidence, photos }, each an array of the
// rows the --print-sql queries return (one query per key).
//
// This tool has no writer. It never inserts into content_owners, content_owner_agreements or
// content_item_owners: an admin confirms each owner first, and a later Issue loads them.
// Production is refused; there is no flag to override that.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const DEVELOPMENT_DB = 'lgfc-litedev';
export const SAMPLE_SIZE = 5;

export const EXPORT_QUERIES = Object.freeze({
	content_items: 'SELECT id, source_owner FROM content_items ORDER BY id',
	rights_evidence:
		"SELECT content_item_id, rights_holder FROM rights_evidence WHERE rights_holder IS NOT NULL AND trim(rights_holder) <> '' ORDER BY content_item_id, id",
	photos: 'SELECT id, rights_notes FROM photos ORDER BY id',
});

const PLACEHOLDER_KEYS = new Set([
	'',
	'unknown',
	'unknown owner',
	'unknown source',
	'not known',
	'none',
	'n a',
	'na',
	'tbd',
	'null',
	'undefined',
	'anonymous',
]);

const MULTI_SEPARATOR = /\s*[;|\n\r]\s*/;

/** Collapses spelling variants: case, accents, punctuation, whitespace, leading "the", copyright marks. */
export function ownerKey(text) {
	if (typeof text !== 'string') return '';
	return text
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/©|\(c\)|\bcopyright\b|\bcourtesy of\b/g, ' ')
		.replace(/&/g, ' and ')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim()
		.replace(/^the\s+/, '')
		.replace(/\s+/g, ' ');
}

export function isPlaceholder(text) {
	return PLACEHOLDER_KEYS.has(ownerKey(text)) || /^[\s?\-–—.]*$/.test(String(text ?? ''));
}

/** Splits one field into owner names. Only ";", "|" and line breaks split; "&", "and" and "/" do not. */
export function splitOwnerText(text) {
	if (typeof text !== 'string') return [];
	return text
		.split(MULTI_SEPARATOR)
		.map((part) => part.trim().replace(/\s+/g, ' '))
		.filter((part) => part && !isPlaceholder(part));
}

export function readPhotoRightsHolder(rightsNotes) {
	if (typeof rightsNotes !== 'string' || !rightsNotes.trim().startsWith('{')) return null;
	try {
		const parsed = JSON.parse(rightsNotes);
		return typeof parsed?.rights_holder === 'string' ? parsed.rights_holder : null;
	} catch {
		return null;
	}
}

const KIND_RULES = [
	['estate', /\bestate\b|\bheirs?\b/],
	['repository', /\blibrary\b|\barchives?\b|\bmuseum\b|\bhall of fame\b|\bhistorical society\b|\bcollection\b|\buniversity\b/],
	[
		'publisher',
		/\bpress\b|\bpublish|\bnews\b|\btimes\b|\btribune\b|\bpost\b|\bherald\b|\bmagazine\b|\bjournal\b|\bdaily\b|\bbooks\b|\bgetty\b|\bwire\b|\bassociated press\b|\bimages\b/,
	],
	['organization', /\binc\b|\bllc\b|\bltd\b|\bcorp|\bcompany\b|\bclub\b|\bsociety\b|\bassociation\b|\bfoundation\b|\byankees\b|\bleague\b/],
];

/** A proposal only: the admin confirms owner_kind. Falls back to person for 2 to 4 plain words. */
export function proposeOwnerKind(displayName) {
	const key = ownerKey(displayName);
	for (const [kind, pattern] of KIND_RULES) {
		if (pattern.test(key)) return kind;
	}
	const words = key.split(' ').filter(Boolean);
	if (words.length >= 2 && words.length <= 4 && !/\d/.test(key)) return 'person';
	return 'organization';
}

/** Collects every record with its owner mentions, by record ref (content_item:<id>, photo:<id>). */
export function collectRecords({ content_items = [], rights_evidence = [], photos = [] }) {
	const records = new Map();
	const ensure = (ref, kind) => {
		if (!records.has(ref)) records.set(ref, { ref, kind, mentions: [] });
		return records.get(ref);
	};
	for (const row of content_items) {
		const record = ensure(`content_item:${row.id}`, 'content_item');
		for (const name of splitOwnerText(row.source_owner)) record.mentions.push({ field: 'source_owner', name });
	}
	for (const row of rights_evidence) {
		const record = ensure(`content_item:${row.content_item_id}`, 'content_item');
		for (const name of splitOwnerText(row.rights_holder)) record.mentions.push({ field: 'rights_holder', name });
	}
	for (const row of photos) {
		const record = ensure(`photo:${row.id}`, 'photo');
		for (const name of splitOwnerText(readPhotoRightsHolder(row.rights_notes))) {
			record.mentions.push({ field: 'rights_holder', name });
		}
	}
	return [...records.values()];
}

function compareRefs(a, b) {
	const [kindA, idA] = a.split(':');
	const [kindB, idB] = b.split(':');
	if (kindA !== kindB) return kindA < kindB ? -1 : 1;
	return Number(idA) - Number(idB) || (idA < idB ? -1 : idA > idB ? 1 : 0);
}

function pickDisplayName(spellings) {
	return [...spellings.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0][0];
}

/** Builds the deterministic proposal. Writes nothing. */
export function buildProposal(exportData) {
	const records = collectRecords(exportData);
	const owners = new Map();
	const unknown = [];
	const multi = [];

	for (const record of records) {
		const keys = new Map();
		for (const mention of record.mentions) {
			const key = ownerKey(mention.name);
			if (!keys.has(key)) keys.set(key, mention.name);
			if (!owners.has(key)) owners.set(key, { key, spellings: new Map(), refs: new Set() });
			const owner = owners.get(key);
			owner.spellings.set(mention.name, (owner.spellings.get(mention.name) ?? 0) + 1);
			owner.refs.add(record.ref);
		}
		if (keys.size === 0) unknown.push(record.ref);
		if (keys.size > 1) multi.push({ record: record.ref, owner_keys: [...keys.keys()].sort() });
	}

	const proposedOwners = [...owners.values()]
		.map((owner) => {
			const refs = [...owner.refs].sort(compareRefs);
			const displayName = pickDisplayName(owner.spellings);
			const spellings = [...owner.spellings.keys()].sort();
			return {
				proposed_display_name: displayName,
				normalised_key: owner.key,
				proposed_owner_kind: proposeOwnerKind(displayName),
				record_count: refs.length,
				content_item_count: refs.filter((ref) => ref.startsWith('content_item:')).length,
				photo_count: refs.filter((ref) => ref.startsWith('photo:')).length,
				sample_record_ids: refs.slice(0, SAMPLE_SIZE),
				record_ids: refs,
				spellings,
				spellings_collapsed: spellings.length > 1,
			};
		})
		.sort((a, b) => b.record_count - a.record_count || (a.normalised_key < b.normalised_key ? -1 : 1));

	unknown.sort(compareRefs);
	multi.sort((a, b) => compareRefs(a.record, b.record));

	return {
		source: '#6200 (#5818 phase 2.2); proposal only, nothing written',
		summary: {
			records_scanned: records.length,
			records_with_owner_text: records.length - unknown.length,
			records_unknown: unknown.length,
			proposed_owners: proposedOwners.length,
			owners_with_collapsed_spellings: proposedOwners.filter((o) => o.spellings_collapsed).length,
			multi_owner_records: multi.length,
		},
		owners: proposedOwners,
		multi_owner_records: multi,
		unknown: { owner_kind: 'unknown', record_ids: unknown },
	};
}

function csvCell(value) {
	const text = Array.isArray(value) ? value.join(' ') : String(value);
	return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(proposal) {
	const header = [
		'proposed_display_name',
		'proposed_owner_kind',
		'record_count',
		'content_item_count',
		'photo_count',
		'sample_record_ids',
		'spellings_collapsed',
		'spellings',
	];
	const rows = proposal.owners.map((o) => header.map((column) => csvCell(o[column])));
	rows.push([
		'unknown',
		'unknown',
		proposal.unknown.record_ids.length,
		proposal.unknown.record_ids.filter((ref) => ref.startsWith('content_item:')).length,
		proposal.unknown.record_ids.filter((ref) => ref.startsWith('photo:')).length,
		csvCell(proposal.unknown.record_ids.slice(0, SAMPLE_SIZE)),
		'false',
		'',
	]);
	return [header.join(','), ...rows.map((row) => row.join(','))].join('\n') + '\n';
}

function queryDevelopment(sql) {
	const out = execFileSync(
		'npx',
		['wrangler', 'd1', 'execute', DEVELOPMENT_DB, '--env', 'preview', '--remote', '--json', '--command', sql],
		{ encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
	);
	const parsed = JSON.parse(out);
	return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((block) => block.results ?? []);
}

export function parseArgs(argv) {
	const args = { format: 'json', input: null, target: null, printSql: false };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--input') args.input = argv[++i];
		else if (arg === '--target') args.target = argv[++i];
		else if (arg === '--format') args.format = argv[++i];
		else if (arg === '--print-sql') args.printSql = true;
		else throw new Error(`Unknown argument: ${arg}`);
	}
	if (!['json', 'csv'].includes(args.format)) throw new Error('--format must be json or csv');
	if (args.target && args.target !== 'development') {
		throw new Error('Only --target development is supported. Production is refused.');
	}
	if (!args.printSql && !args.input && !args.target) throw new Error('Give --input <export.json>, --target development or --print-sql');
	return args;
}

function main(argv) {
	const args = parseArgs(argv);
	if (args.printSql) {
		for (const [key, sql] of Object.entries(EXPORT_QUERIES)) process.stdout.write(`-- ${key}\n${sql};\n`);
		return;
	}
	const exportData = args.input
		? JSON.parse(readFileSync(args.input, 'utf8'))
		: Object.fromEntries(Object.entries(EXPORT_QUERIES).map(([key, sql]) => [key, queryDevelopment(sql)]));
	const proposal = buildProposal(exportData);
	process.stdout.write(args.format === 'csv' ? toCsv(proposal) : `${JSON.stringify(proposal, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
	try {
		main(process.argv.slice(2));
	} catch (error) {
		process.stderr.write(`${error.message}\n`);
		process.exit(1);
	}
}
