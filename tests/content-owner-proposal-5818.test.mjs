import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
	EXPORT_QUERIES,
	buildProposal,
	ownerKey,
	parseArgs,
	proposeOwnerKind,
	readPhotoRightsHolder,
	splitOwnerText,
	toCsv,
} from '../scripts/migrations/content-owner-proposal-5818.mjs';

const SCRIPT = new URL('../scripts/migrations/content-owner-proposal-5818.mjs', import.meta.url);

function fixture() {
	return {
		content_items: [
			{ id: 1, source_owner: 'Jonathan Eig' },
			{ id: 2, source_owner: 'jonathan  eig' },
			{ id: 3, source_owner: 'The Library of Congress' },
			{ id: 4, source_owner: null },
			{ id: 5, source_owner: '   ' },
			{ id: 6, source_owner: 'Unknown' },
			{ id: 7, source_owner: 'Associated Press; Estate of Eleanor Gehrig' },
			{ id: 8, source_owner: 'Simon & Schuster' },
			{ id: 10, source_owner: 'Library of Congress' },
		],
		rights_evidence: [
			{ content_item_id: 3, rights_holder: 'Library of Congress.' },
			{ content_item_id: 4, rights_holder: 'Getty Images' },
			{ content_item_id: 8, rights_holder: 'Simon and Schuster' },
		],
		photos: [
			{ id: 20, rights_notes: JSON.stringify({ rights_holder: 'Associated Press', rights_class: 'licensed' }) },
			{ id: 21, rights_notes: JSON.stringify({ rights_holder: '' }) },
			{ id: 22, rights_notes: 'Legacy free text, not JSON' },
			{ id: 23, rights_notes: null },
			{ id: 24, rights_notes: JSON.stringify({ rights_holder: 'ASSOCIATED PRESS' }) },
		],
	};
}

function ownerByKey(proposal, key) {
	return proposal.owners.find((owner) => owner.normalised_key === key);
}

describe('content owner proposal (#6200)', () => {
	it('collapses variant spellings into one owner and flags the collapse', () => {
		const proposal = buildProposal(fixture());
		const eig = ownerByKey(proposal, 'jonathan eig');
		expect(eig.record_ids).toEqual(['content_item:1', 'content_item:2']);
		expect(eig.spellings).toEqual(['Jonathan Eig', 'jonathan eig']);
		expect(eig.proposed_display_name).toBe('Jonathan Eig');
		expect(eig.spellings_collapsed).toBe(true);

		const loc = ownerByKey(proposal, 'library of congress');
		expect(loc.record_ids).toEqual(['content_item:3', 'content_item:10']);
		expect(loc.spellings_collapsed).toBe(true);
		expect(loc.proposed_owner_kind).toBe('repository');

		const ap = ownerByKey(proposal, 'associated press');
		expect(ap.record_ids).toEqual(['content_item:7', 'photo:20', 'photo:24']);
		expect(ap.content_item_count).toBe(1);
		expect(ap.photo_count).toBe(2);
		expect(ap.proposed_owner_kind).toBe('publisher');

		expect(ownerByKey(proposal, 'simon and schuster').record_ids).toEqual(['content_item:8']);
	});

	it('lists records with no owner text as unknown and never guesses', () => {
		const proposal = buildProposal(fixture());
		expect(proposal.unknown.owner_kind).toBe('unknown');
		expect(proposal.unknown.record_ids).toEqual(['content_item:5', 'content_item:6', 'photo:21', 'photo:22', 'photo:23']);
		expect(ownerByKey(proposal, 'unknown')).toBeUndefined();
		expect(ownerByKey(proposal, 'getty images').record_ids).toEqual(['content_item:4']);
	});

	it('marks Multi when a record names two owners', () => {
		const proposal = buildProposal(fixture());
		expect(proposal.multi_owner_records).toEqual([
			{ record: 'content_item:7', owner_keys: ['associated press', 'estate of eleanor gehrig'] },
		]);
		expect(ownerByKey(proposal, 'estate of eleanor gehrig').proposed_owner_kind).toBe('estate');
		expect(splitOwnerText('Simon & Schuster')).toEqual(['Simon & Schuster']);
		expect(splitOwnerText('A | Bettmann / Getty Images\nC')).toEqual(['A', 'Bettmann / Getty Images', 'C']);
		expect(splitOwnerText('A; unknown')).toEqual(['A']);
	});

	it('covers every record with owner text', () => {
		const proposal = buildProposal(fixture());
		const covered = new Set(proposal.owners.flatMap((owner) => owner.record_ids));
		const all = new Set([...covered, ...proposal.unknown.record_ids]);
		expect(all.size).toBe(proposal.summary.records_scanned);
		for (const ref of proposal.unknown.record_ids) expect(covered.has(ref)).toBe(false);
		expect(proposal.summary.records_with_owner_text).toBe(covered.size);
	});

	it('is deterministic regardless of input order', () => {
		const forward = buildProposal(fixture());
		const shuffled = fixture();
		for (const key of Object.keys(shuffled)) shuffled[key].reverse();
		expect(buildProposal(shuffled)).toEqual(forward);
		expect(toCsv(buildProposal(shuffled))).toBe(toCsv(forward));
	});

	it('orders owners by record count then key, with samples capped at five', () => {
		const many = { content_items: Array.from({ length: 7 }, (_, i) => ({ id: i + 1, source_owner: 'Babe Ruth' })) };
		const proposal = buildProposal({ ...many, photos: [{ id: 1, rights_notes: '{"rights_holder":"Zeta Press"}' }] });
		expect(proposal.owners.map((o) => o.normalised_key)).toEqual(['babe ruth', 'zeta press']);
		expect(proposal.owners[0].sample_record_ids).toHaveLength(5);
		expect(proposal.owners[0].record_count).toBe(7);
		expect(proposal.owners[0].proposed_owner_kind).toBe('person');
	});

	it('normalises keys and reads photo rights_holder safely', () => {
		expect(ownerKey('© The  Sporting News.')).toBe('sporting news');
		expect(ownerKey('Courtesy of Getty Images')).toBe('getty images');
		expect(readPhotoRightsHolder('{"rights_holder":"X"}')).toBe('X');
		expect(readPhotoRightsHolder('{broken')).toBeNull();
		expect(readPhotoRightsHolder('plain text')).toBeNull();
		expect(proposeOwnerKind('New York Yankees')).toBe('organization');
	});

	it('writes nothing: no insert, update or delete and no writer path', () => {
		const source = readFileSync(SCRIPT, 'utf8');
		expect(source).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE)\b\s+(INTO\s+)?\w/i);
		for (const sql of Object.values(EXPORT_QUERIES)) expect(sql).toMatch(/^SELECT /);
		expect(source).not.toMatch(/lgfc_lite\b/);
	});

	it('refuses Production and unknown targets', () => {
		expect(() => parseArgs(['--target', 'production'])).toThrow(/Production is refused/);
		expect(() => parseArgs([])).toThrow(/--input/);
		expect(parseArgs(['--target', 'development', '--format', 'csv'])).toMatchObject({
			target: 'development',
			format: 'csv',
		});
	});
});
