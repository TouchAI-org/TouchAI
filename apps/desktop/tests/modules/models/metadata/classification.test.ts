import {
    closeTestDatabases,
    openMigratedDatabase,
    routeQueriesTo,
} from '@tests/database/sqliteHarness';
import type { ModelInfo } from '@touchai/models/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { createModelMetadata } from '@/modules/models';

afterEach(closeTestDatabases);

function catalog(type = 'embedding') {
    return {
        vendor: {
            models: { 'vector-v1': { id: 'vector-v1', name: 'Vector', type, family: 'vector' } },
        },
    };
}

const discovered: ModelInfo[] = [
    { id: 'vector-v1', name: 'Gateway name' },
    { id: 'vector', name: 'Family' },
    { id: 'vector-v1-latest', name: 'Fuzzy' },
    { id: 'gateway/vector-v1', name: 'Guessed prefix' },
];

describe('given catalog types share the existing transactional offline cache', () => {
    it('user can classify an explicit alias after refresh without accepting a guessed name or case-folded id', async () => {
        const database = openMigratedDatabase();
        routeQueriesTo(database);
        const owner = createModelMetadata({
            fetch: async () =>
                Response.json({
                    vendor: {
                        models: {
                            'Vector-V1': {
                                id: 'vector-api',
                                name: 'Vector',
                                type: 'embedding',
                                canonical_model_id: 'vendor/vector-v1',
                                family: 'vector',
                            },
                        },
                    },
                }),
            report() {},
        });
        try {
            await owner.refresh({ force: true });
            const candidates = [
                'Vector-V1',
                'vector-api',
                'vendor/vector-v1',
                'vector-v1',
                'vector',
            ].map((id) => ({ id, name: id }));
            expect(
                (await owner.classify(candidates)).map(({ id, catalogType }) => [id, catalogType])
            ).toEqual([
                ['Vector-V1', 'embedding'],
                ['vector-api', 'embedding'],
                ['vendor/vector-v1', 'embedding'],
                ['vector-v1', undefined],
                ['vector', undefined],
            ]);
        } finally {
            await owner.dispose();
        }
    });

    it('user receives a typed offline seed when starting with an empty cache and no network', async () => {
        const database = openMigratedDatabase();
        routeQueriesTo(database);
        const owner = createModelMetadata({
            fetch: async () => {
                throw new Error('offline');
            },
            report() {},
        });
        try {
            await owner.initialize();
            expect(
                await owner.classify([{ id: 'text-embedding-3-small', name: 'Gateway' }])
            ).toEqual([
                { id: 'text-embedding-3-small', name: 'Gateway', catalogType: 'embedding' },
            ]);
        } finally {
            await owner.dispose();
        }
    });

    it('user receives only exact classification after refresh, owner restart and an unchanged response', async () => {
        const database = openMigratedDatabase();
        routeQueriesTo(database);
        const owner = createModelMetadata({
            fetch: async () => Response.json(catalog(), { headers: { etag: 'typed' } }),
            report() {},
        });
        await owner.refresh({ force: true });
        const expected = [{ ...discovered[0], catalogType: 'embedding' }, ...discovered.slice(1)];
        expect(await owner.classify(discovered)).toEqual(expected);
        expect(
            database
                .prepare('SELECT model_type FROM llm_metadata WHERE model_id = ?')
                .get('vector-v1')
        ).toEqual({ model_type: 'embedding' });
        await owner.dispose();

        let conditional: string | null = null;
        const restarted = createModelMetadata({
            fetch: async (_url, init) => {
                conditional = new Headers(init?.headers).get('if-none-match');
                return new Response(null, { status: 304 });
            },
            report() {},
        });
        try {
            await restarted.initialize();
            expect(await restarted.classify(discovered)).toEqual(expected);
            expect(await restarted.refresh({ force: true })).toEqual({ status: 'unchanged' });
            expect(conditional).toBe('typed');
            expect(await restarted.classify(discovered)).toEqual(expected);
        } finally {
            await restarted.dispose();
        }
    });

    it('user keeps cached classification after a failed replacement and receives the new classification after recovery', async () => {
        const database = openMigratedDatabase();
        routeQueriesTo(database);
        let type = 'embedding';
        const owner = createModelMetadata({
            fetch: async () => Response.json(catalog(type)),
            report() {},
        });
        try {
            await owner.refresh({ force: true });
            database.exec(
                "CREATE TEMP TRIGGER reject_catalog BEFORE INSERT ON llm_metadata BEGIN SELECT RAISE(ABORT, 'fixture refusal'); END"
            );
            type = 'reranking';
            await expect(owner.refresh({ force: true })).rejects.toBeInstanceOf(Error);
            expect((await owner.classify(discovered))[0]?.catalogType).toBe('embedding');
            database.exec('DROP TRIGGER reject_catalog');
            await owner.refresh({ force: true });
            expect((await owner.classify(discovered))[0]?.catalogType).toBe('reranking');
        } finally {
            await owner.dispose();
        }
    });

    it('user keeps explicit endpoint capabilities and unknown future catalog types without fabricating operations', async () => {
        const database = openMigratedDatabase();
        routeQueriesTo(database);
        const owner = createModelMetadata({
            fetch: async () => Response.json(catalog('future-type')),
            report() {},
        });
        const upstream: ModelInfo = {
            ...discovered[0]!,
            capabilities: { operations: { language: {}, image: {} } },
        };
        try {
            await owner.refresh({ force: true });
            expect(await owner.classify([upstream])).toEqual([upstream]);
            expect(database.prepare('SELECT model_type FROM llm_metadata').get()).toEqual({
                model_type: 'future-type',
            });
            await owner.dispose();
            await expect(owner.classify(discovered)).rejects.toMatchObject({ name: 'AbortError' });
        } finally {
            await owner.dispose();
        }
    });

    it('user receives no stale classification when a refresh removes a previously declared type', async () => {
        const database = openMigratedDatabase();
        routeQueriesTo(database);
        let type = 'embedding';
        const owner = createModelMetadata({
            fetch: async () => Response.json(catalog(type)),
            report() {},
        });
        try {
            await owner.refresh({ force: true });
            const previous = await owner.classify(discovered);
            type = '';
            await owner.refresh({ force: true });
            expect(await owner.classify(previous)).toEqual(discovered);
        } finally {
            await owner.dispose();
        }
    });

    it('user can cancel classification while storage is pending and retry without receiving a late result', async () => {
        const database = openMigratedDatabase();
        let release!: () => void;
        let blocked = true;
        const entered = Promise.withResolvers<void>();
        routeQueriesTo(database, {
            beforeQuery({ sql }) {
                if (blocked && sql.includes('model_type')) {
                    entered.resolve();
                    return new Promise<void>((resolve) => {
                        release = resolve;
                    });
                }
            },
        });
        const owner = createModelMetadata({
            fetch: async () => {
                throw new Error('offline');
            },
            report() {},
        });
        const controller = new AbortController();
        try {
            const pending = owner.classify(discovered, controller.signal);
            const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
            await entered.promise;
            controller.abort();
            await cancelled;
            blocked = false;
            release();
            expect(await owner.classify(discovered)).toEqual(discovered);
        } finally {
            release?.();
            await owner.dispose();
        }
    });
});
