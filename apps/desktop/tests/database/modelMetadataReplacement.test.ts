import { replaceModelMetadataCache } from '@database/queries/modelMetadata';
import type { NewLlmMetadata } from '@database/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDatabases, openMigratedDatabase, routeQueriesTo } from './sqliteHarness';

let database: ReturnType<typeof openMigratedDatabase>;
const policy = { candidates: () => [], resolve: () => [] };
const rows = (): NewLlmMetadata[] =>
    Array.from({ length: 421 }, (_, index) => ({
        model_id: `vendor/model-${index}`,
        name: `Model '${index}' 中文`,
        modalities: '{"input":["text","image"],"output":["text"]}',
        ...(index % 2 === 0
            ? {
                  attachment: 1,
                  temperature: 0,
                  reasoning: 1,
                  reasoning_options: '[{"type":"toggle"}]',
                  input_cost_per_million: '0.000001',
                  output_cost_per_million: '2.50',
                  cost_tiers: '[{"above":200000,"input":3.25}]',
                  cost_currency: 'EUR',
                  knowledge: null,
                  created_at: '2026-01-01 01:02:03',
              }
            : {}),
    }));
const contents = () => ({
    metadataList: rows(),
    aliasList: Array.from({ length: 1003 }, (_, index) => ({
        alias: `alias-${index}`,
        model_id: `vendor/model-${index % 421}`,
    })),
});

beforeEach(() => {
    database = openMigratedDatabase();
    routeQueriesTo(database);
});
afterEach(closeTestDatabases);

describe('given a model catalog exceeds one import batch', () => {
    it('user refreshes the catalog and keeps exact prices, Unicode, defaults and aliases across all batches', async () => {
        const catalog = contents();
        catalog.metadataList[0]!.id = 500;
        catalog.metadataList[0]!.updated_at = '2026-02-01 02:03:04';
        await replaceModelMetadataCache(catalog, { markUpdatedAt: true, sourceEtag: 'v2' }, policy);
        const stored = database.prepare('SELECT * FROM llm_metadata ORDER BY id').all();
        const expected = catalog.metadataList;
        expect(stored).toHaveLength(421);
        for (const [index, row] of stored.entries()) {
            expect(row).toMatchObject(expected[index]!);
            expect(row.updated_at).toEqual(expect.any(String));
            if (index % 2 === 1)
                expect(row).toMatchObject({
                    attachment: 0,
                    temperature: 1,
                    reasoning: 0,
                    reasoning_options: null,
                    input_cost_per_million: null,
                    created_at: expect.any(String),
                });
        }
        expect(database.prepare('SELECT count(*) AS n FROM llm_metadata_aliases').get()).toEqual({
            n: 1003,
        });
        expect(
            database
                .prepare('SELECT model_id FROM llm_metadata_aliases WHERE alias = ?')
                .get('alias-1002')
        ).toEqual({ model_id: 'vendor/model-160' });
        expect(
            database
                .prepare("SELECT value FROM statistics WHERE key = 'model_metadata_source_etag'")
                .get()
        ).toEqual({ value: 'v2' });
    });

    it('user imports repeated identities across batches and keeps the first model and alias', async () => {
        const catalog = contents();
        catalog.metadataList.push({ ...catalog.metadataList[0]!, name: 'Duplicate' });
        catalog.aliasList.push({ alias: 'alias-0', model_id: 'vendor/model-1' });
        await replaceModelMetadataCache(catalog, { markUpdatedAt: false }, policy);
        expect(
            database
                .prepare('SELECT name FROM llm_metadata WHERE model_id = ?')
                .get('vendor/model-0')
        ).toEqual({ name: "Model '0' 中文" });
        expect(
            database
                .prepare('SELECT model_id FROM llm_metadata_aliases WHERE alias = ?')
                .get('alias-0')
        ).toEqual({ model_id: 'vendor/model-0' });
        expect(database.prepare('SELECT count(*) AS n FROM statistics').get()).toEqual({ n: 0 });
    });

    it('user receives a failed refresh for an explicit invalid null instead of silently receiving a default', async () => {
        await replaceModelMetadataCache(contents(), { markUpdatedAt: false }, policy);
        const before = database.prepare('SELECT * FROM llm_metadata ORDER BY id').all();
        const catalog = contents();
        catalog.metadataList[420]!.temperature = null as unknown as number;
        await expect(
            replaceModelMetadataCache(catalog, { markUpdatedAt: true }, policy)
        ).rejects.toBeInstanceOf(Error);
        expect(database.prepare('SELECT * FROM llm_metadata ORDER BY id').all()).toEqual(before);
        expect(database.prepare('SELECT count(*) AS n FROM statistics').get()).toEqual({ n: 0 });
    });

    it('user encounters a late import failure and retains the previous complete catalog and check marker', async () => {
        await replaceModelMetadataCache(
            contents(),
            { markUpdatedAt: true, sourceEtag: 'old' },
            policy
        );
        const before = database.prepare('SELECT * FROM llm_metadata ORDER BY id').all();
        const aliases = database.prepare('SELECT * FROM llm_metadata_aliases ORDER BY alias').all();
        const markers = database.prepare('SELECT * FROM statistics ORDER BY key').all();
        const next = contents();
        next.metadataList[420]!.name = 'Rejected';
        database.exec(
            "CREATE TEMP TRIGGER reject_late_metadata BEFORE INSERT ON llm_metadata WHEN new.name = 'Rejected' BEGIN SELECT RAISE(ABORT, 'fixture late refusal'); END;"
        );
        await expect(
            replaceModelMetadataCache(next, { markUpdatedAt: true, sourceEtag: 'new' }, policy)
        ).rejects.toBeInstanceOf(Error);
        expect(database.prepare('SELECT * FROM llm_metadata ORDER BY id').all()).toEqual(before);
        expect(database.prepare('SELECT * FROM llm_metadata_aliases ORDER BY alias').all()).toEqual(
            aliases
        );
        expect(database.prepare('SELECT * FROM statistics ORDER BY key').all()).toEqual(markers);
        database.exec('DROP TRIGGER reject_late_metadata');
        await replaceModelMetadataCache(next, { markUpdatedAt: true, sourceEtag: 'new' }, policy);
        expect(
            database
                .prepare('SELECT name FROM llm_metadata WHERE model_id = ?')
                .get('vendor/model-420')
        ).toEqual({ name: 'Rejected' });
    });
});
