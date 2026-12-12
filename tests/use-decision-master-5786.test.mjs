import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = 'migrations/0115_use_decision_master_5786.sql';

function applyMigrations(upTo) {
	const db = new DatabaseSync(':memory:');
	for (const f of readdirSync('migrations')
		.filter((n) => n.endsWith('.sql'))
		.sort()) {
		if (upTo && f > upTo) break;
		db.exec(readFileSync(`migrations/${f}`, 'utf8'));
	}
	return db;
}

function seedPhoto(db, url = 'https://example.test/photo.jpg') {
	db.exec(`INSERT INTO photos (url) VALUES ('${url}')`);
	return db.prepare('SELECT last_insert_rowid() AS id').get().id;
}

function schemaRows(db) {
	return db
		.prepare(
			"SELECT type, name, sql FROM sqlite_master WHERE type IN ('table', 'view', 'trigger') AND name NOT LIKE 'sqlite_%' ORDER BY type, name",
		)
		.all();
}

describe('0115 use decision master (#5786 phase 1.1 / #6043)', () => {
	it('applies on a fresh development database and remains idempotent', () => {
		const db = applyMigrations();
		expect(() => db.exec(readFileSync(MIGRATION, 'utf8'))).not.toThrow();
		expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'content_use_decision'").get()).toBeTruthy();
		expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'content_use_decision_history'").get()).toBeTruthy();
	});

	it('defaults written permission and interim status to pending', () => {
		const db = applyMigrations();
		const photoId = seedPhoto(db);

		db.exec(`INSERT INTO content_use_decision (photo_id) VALUES (${photoId})`);

		const row = db
			.prepare('SELECT written_permission, interim_status, approved_use, permitted_website, permitted_social FROM content_use_decision')
			.get();
		expect(row).toMatchObject({
			written_permission: 'pending',
			interim_status: 'pending',
			approved_use: 'ALL',
			permitted_website: 1,
			permitted_social: 1,
		});
	});

	it('rejects channel flags that conflict with approved_use', () => {
		const db = applyMigrations();
		const photoId = seedPhoto(db);

		expect(() =>
			db.exec(
				`INSERT INTO content_use_decision (photo_id, approved_use, permitted_website, permitted_social) VALUES (${photoId}, 'Website Only', 1, 1)`,
			),
		).toThrow();
	});

	it('rejects permit overrides without all required fields', () => {
		const db = applyMigrations();
		const photoId = seedPhoto(db);

		expect(() =>
			db.exec(
				`INSERT INTO content_use_decision (photo_id, override_kind, override_start, override_admin, override_reason) VALUES (${photoId}, 'permit', '2026-12-11T00:00:00Z', 'cursor', '#6043 dark build')`,
			),
		).toThrow();
	});

	it('requires exactly one content item or photo key', () => {
		const db = applyMigrations();
		const photoId = seedPhoto(db);

		expect(() => db.exec(`INSERT INTO content_use_decision DEFAULT VALUES`)).toThrow();
		expect(() => db.exec(`INSERT INTO content_use_decision (content_item_id, photo_id) VALUES (1, ${photoId})`)).toThrow();
	});

	it('records history rows when records change', () => {
		const db = applyMigrations();
		const photoId = seedPhoto(db);

		db.exec(`INSERT INTO content_use_decision (photo_id) VALUES (${photoId})`);
		db.exec("UPDATE content_use_decision SET written_permission = 'granted', interim_status = 'granted', notes = '#6043 test update'");

		const rows = db.prepare('SELECT action, before_json, after_json FROM content_use_decision_history ORDER BY id').all();
		expect(rows.map((r) => r.action)).toEqual(['insert', 'update']);
		expect(rows[1].before_json).toContain('"written_permission":"pending"');
		expect(rows[1].after_json).toContain('"written_permission":"granted"');
	});

	it('does not alter existing table, view, or trigger definitions', () => {
		const db = applyMigrations('0114_seed_metmuseum_source_5853.sql');
		const before = schemaRows(db);

		db.exec(readFileSync(MIGRATION, 'utf8'));

		const afterByName = new Map(schemaRows(db).map((row) => [`${row.type}:${row.name}`, row.sql]));
		for (const row of before) {
			expect(afterByName.get(`${row.type}:${row.name}`)).toBe(row.sql);
		}
	});
});
