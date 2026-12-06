import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const { DatabaseSync } = createRequire(import.meta.url)(
    'node:sqlite'
) as typeof import('node:sqlite');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/database');
const journal = JSON.parse(readFileSync(join(root, 'drizzle/meta/_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
};
const migrations = journal.entries.map(({ tag }) =>
    readFileSync(join(root, `drizzle/${tag}.sql`), 'utf8')
);
const artifact = (path: string) => readFileSync(join(root, `artifacts/${path}.sql`), 'utf8');
function migrate(database: SqliteDatabase, sql = migrations) {
    database.exec('BEGIN IMMEDIATE');
    try {
        for (const migration of sql) database.exec(migration);
        database.exec('COMMIT');
    } catch (error) {
        database.exec('ROLLBACK');
        throw error;
    }
}
function seed(database: SqliteDatabase) {
    database.exec(`INSERT INTO providers (id, name, driver, api_endpoint, logo) VALUES (1, 'Gateway', 'openai-compatible', 'https://fixture.invalid', 'openai');
        INSERT INTO models (provider_id, name, model_id, is_custom_metadata, context_limit) VALUES (1, 'Custom', 'vector', 1, 400);
        INSERT INTO llm_metadata (model_id, name, modalities, input_cost_per_million) VALUES ('vector', 'Vector', '{"input":["text"],"output":["text"]}', '0.02');
        INSERT INTO llm_metadata_aliases (alias, model_id) VALUES ('vector', 'vector');
        INSERT INTO statistics (key, value) VALUES ('model_metadata_source_etag', 'before-types'), ('model_metadata_last_checked_at', '2099-01-01'), ('unrelated', 'keep');`);
}

describe('given a database from before catalog types were retained', () => {
    it('user keeps saved overrides and prices when upgrading and the next refresh can fetch a full typed catalog', () => {
        const database = new DatabaseSync(':memory:');
        try {
            migrate(database, migrations.slice(0, 8));
            seed(database);
            const saved = database.prepare('SELECT * FROM models').all();
            migrate(database, migrations.slice(8));
            expect(database.prepare('SELECT * FROM models').all()).toEqual(saved);
            expect(
                database
                    .prepare('SELECT model_type, input_cost_per_million FROM llm_metadata')
                    .get()
            ).toEqual({ model_type: null, input_cost_per_million: '0.02' });
            expect(database.prepare('SELECT key, value FROM statistics').all()).toEqual([
                { key: 'unrelated', value: 'keep' },
            ]);
        } finally {
            database.close();
        }
    });

    it('user retains the old data after an interrupted upgrade and can upgrade successfully afterward', () => {
        const database = new DatabaseSync(':memory:');
        try {
            migrate(database, migrations.slice(0, 8));
            seed(database);
            const before = database.prepare('SELECT * FROM llm_metadata').all();
            const markers = database.prepare('SELECT * FROM statistics').all();
            expect(() =>
                migrate(database, [...migrations.slice(8), 'SELECT fixture_missing_column'])
            ).toThrow('fixture_missing_column');
            expect(database.prepare('SELECT * FROM llm_metadata').all()).toEqual(before);
            expect(database.prepare('SELECT * FROM statistics').all()).toEqual(markers);
            migrate(database, migrations.slice(8));
            expect(database.prepare('SELECT model_type FROM llm_metadata').get()).toEqual({
                model_type: null,
            });
        } finally {
            database.close();
        }
    });

    it.each([false, true])(
        'user restores model settings and %s typed metadata through the shipped export and import artifacts',
        (typed) => {
            const scratch = mkdtempSync(join(tmpdir(), 'touchai-catalog-restore-'));
            const source = new DatabaseSync(join(scratch, 'source.sqlite'));
            const backup = new DatabaseSync(join(scratch, 'backup.sqlite'));
            const target = new DatabaseSync(':memory:');
            try {
                migrate(source, typed ? migrations : migrations.slice(0, 8));
                seed(source);
                if (typed) source.exec("UPDATE llm_metadata SET model_type = 'embedding'");
                else migrate(source, migrations.slice(8));
                const saved = source
                    .prepare('SELECT name, is_custom_metadata, context_limit FROM models')
                    .all();
                migrate(backup);
                backup.prepare('ATTACH DATABASE ? AS imported').run(join(scratch, 'source.sqlite'));
                backup.exec(artifact('storage/export_models'));
                backup.exec('DETACH DATABASE imported');
                migrate(target);
                target.prepare('ATTACH DATABASE ? AS imported').run(join(scratch, 'backup.sqlite'));
                target.exec(artifact('import/models'));
                expect(
                    target
                        .prepare('SELECT name, is_custom_metadata, context_limit FROM models')
                        .all()
                ).toEqual(saved);
                expect(
                    target
                        .prepare('SELECT model_type, input_cost_per_million FROM llm_metadata')
                        .get()
                ).toEqual({
                    model_type: typed ? 'embedding' : null,
                    input_cost_per_million: '0.02',
                });
            } finally {
                target.close();
                backup.close();
                source.close();
                rmSync(scratch, { recursive: true, force: true });
            }
        }
    );
});
