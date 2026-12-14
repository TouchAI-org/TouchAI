import {
    closeTestDatabases,
    openMigratedDatabase,
    routeQueriesTo,
} from '@tests/database/sqliteHarness';
import { afterEach, describe, expect, it } from 'vitest';

import { getModelTypes } from '@/app/api/models/catalog';
import { findModelOption, getActiveModel, listModelOptions } from '@/app/api/models/selection';
import { persistRefreshedModels } from '@/modules/models/metadata/refresh.io';
import { syncAllModelsMetadata } from '@/modules/models/metadata/sync.io';

afterEach(closeTestDatabases);

function fixture() {
    const database = openMigratedDatabase();
    routeQueriesTo(database);
    database.exec(`INSERT INTO providers (id, name, driver, api_endpoint, api_key, config_json, logo) VALUES
        (1, 'First', 'openai-compatible', 'https://first.invalid/v1', 'first-fixture-secret', '{"headers":{"Authorization":"fixture"}}', 'openai'),
        (2, 'Second', 'openai-compatible', 'https://second.invalid/v1', 'second-fixture-secret', '{}', 'openai');
        INSERT INTO models (id, provider_id, name, model_id, is_default, tool_call, attachment, modalities) VALUES
        (1, 1, 'Default model', 'same-model', 1, 1, 1, '{"input":["text","image"],"output":["text"]}'),
        (2, 2, 'Alternative model', 'same-model', 0, 0, 0, NULL);`);
    return database;
}

describe('given ordinary window model queries use the app display contract', () => {
    it('user views saved models then receives exact cached types without changing saved model metadata', async () => {
        const database = fixture();
        database.exec(`INSERT INTO llm_metadata (model_id, name, model_type, modalities) VALUES
            ('same-model', 'Catalog image', 'image', '{"input":["text"],"output":["image"]}');`);
        const saved = database.prepare('SELECT * FROM models ORDER BY id').all();
        const choices = await listModelOptions();
        expect(choices.map((choice) => getModelTypes(choice))).toEqual([['image'], ['image']]);
        expect(getModelTypes((await getActiveModel())!)).toEqual(['image']);
        expect(
            getModelTypes((await findModelOption({ providerId: 2, modelId: 'same-model' }))!)
        ).toEqual(['image']);
        expect(database.prepare('SELECT * FROM models ORDER BY id').all()).toEqual(saved);
    });

    it('user views explicit multi-operation models then sees declarations instead of a conflicting catalog type', async () => {
        const database = fixture();
        database.exec(`INSERT INTO llm_metadata (model_id, name, model_type, modalities) VALUES
            ('same-model', 'Conflicting embedding', 'embedding', '{"input":["text"],"output":["text"]}');`);
        database
            .prepare('UPDATE models SET upstream_metadata = ? WHERE id = 1')
            .run(JSON.stringify({ operations: JSON.stringify({ language: {}, image: {} }) }));
        const choices = await listModelOptions();
        expect(getModelTypes(choices[0]!)).toEqual(['chat', 'image']);
        expect(choices).toHaveLength(1);
        expect(await findModelOption({ providerId: 2, modelId: 'same-model' })).toBeNull();
    });

    it('user saves a model whose name only resembles a catalog entry then sees unknown instead of following a metadata alias', async () => {
        const database = fixture();
        database.exec(`INSERT INTO llm_metadata (model_id, name, model_type, modalities) VALUES
            ('canonical-model', 'Image', 'image', '{"input":["text"],"output":["image"]}');
            INSERT INTO llm_metadata_aliases (alias, model_id) VALUES ('same-model', 'canonical-model');`);
        expect((await listModelOptions()).map((choice) => getModelTypes(choice))).toEqual([[], []]);
    });

    it.each([null, '{}', 'invalid', '{"operations":"invalid"}'])(
        'user views an unclassified saved model with metadata %s then sees unknown rather than an image-name or modality guess',
        async (metadata) => {
            const database = fixture();
            database
                .prepare('UPDATE models SET model_id = ?, upstream_metadata = ? WHERE id = 1')
                .run('gpt-image-unknown', metadata);
            expect(getModelTypes((await getActiveModel())!)).toEqual([]);
        }
    );

    it('user sees default and alternative metadata without any connection secrets or executable provider', async () => {
        fixture();
        const active = await getActiveModel();
        const options = await listModelOptions();
        expect(active).toMatchObject({
            id: 1,
            model_id: 'same-model',
            provider_id: 1,
            name: 'Default model',
            tool_call: 1,
            attachment: 1,
        });
        expect(options.map(({ id, provider_name }) => ({ id, provider_name }))).toEqual([
            { id: 1, provider_name: 'First' },
            { id: 2, provider_name: 'Second' },
        ]);
        expect(JSON.stringify({ active, options })).not.toMatch(
            /fixture-secret|api_key|api_endpoint|provider_config_json|Authorization/
        );
        expect(options.every((option) => !('request' in option) && !('stream' in option))).toBe(
            true
        );
    });

    it('user resolves a saved override by both connection and model identity rather than another provider with the same model name', async () => {
        fixture();
        expect(await findModelOption({ providerId: 2, modelId: 'same-model' })).toMatchObject({
            id: 2,
            provider_id: 2,
            name: 'Alternative model',
        });
        expect(await findModelOption({ providerId: 2, modelId: 'missing-model' })).toBeNull();
        expect((await listModelOptions({ providerId: 2 })).map(({ id }) => id)).toEqual([2]);
    });

    it('user sees no active default when its provider is disabled while saved alternatives remain discoverable', async () => {
        const database = fixture();
        database.exec('UPDATE providers SET enabled = 0 WHERE id = 1');
        expect(await getActiveModel()).toBeNull();
        expect(
            (await listModelOptions()).map(({ id, provider_enabled }) => ({ id, provider_enabled }))
        ).toEqual([
            { id: 1, provider_enabled: 0 },
            { id: 2, provider_enabled: 1 },
        ]);
    });

    it('user sees language and image choices after refreshing while embedding and rerank-only models stay outside chat', async () => {
        fixture();
        await persistRefreshedModels({
            providerId: 1,
            models: [
                { id: 'chat', name: 'Chat', capabilities: { operations: { language: {} } } },
                { id: 'canvas', name: 'Image', capabilities: { operations: { image: {} } } },
                {
                    id: 'vectors',
                    name: 'Embedding',
                    capabilities: { operations: { embedding: {} } },
                },
                { id: 'rank', name: 'Rerank', capabilities: { operations: { rerank: {} } } },
                {
                    id: 'mixed',
                    name: 'Mixed',
                    capabilities: { operations: { language: {}, embedding: {} } },
                },
                {
                    id: 'image-vectors',
                    name: 'Image and embedding',
                    capabilities: { operations: { image: {}, embedding: {} } },
                },
                { id: 'none', name: 'No chat operation', capabilities: { operations: {} } },
            ],
        });
        await syncAllModelsMetadata();

        expect((await listModelOptions({ providerId: 1 })).map(({ model_id }) => model_id)).toEqual(
            ['same-model', 'chat', 'canvas', 'mixed', 'image-vectors']
        );
        expect(await findModelOption({ providerId: 1, modelId: 'canvas' })).toMatchObject({
            name: 'Image',
        });
        expect(await findModelOption({ providerId: 1, modelId: 'vectors' })).toBeNull();
        expect(await findModelOption({ providerId: 1, modelId: 'rank' })).toBeNull();
    });

    it('user can keep an image model as the active choice but cannot restore an embedding-only default into chat', async () => {
        const database = fixture();
        for (const [operations, eligible] of [
            [{ image: {} }, true],
            [{ language: {} }, true],
            [{ embedding: {} }, false],
            [{ rerank: {} }, false],
        ] as const) {
            database
                .prepare('UPDATE models SET upstream_metadata = ? WHERE id = 1')
                .run(JSON.stringify({ operations: JSON.stringify(operations) }));
            if (eligible) expect(await getActiveModel()).toMatchObject({ id: 1 });
            else expect(await getActiveModel()).toBeNull();
        }
    });

    it.each([
        null,
        '{}',
        '{"context_limit":1000}',
        '{"operations":"invalid"}',
        '{"operations":false}',
        'invalid',
    ])(
        'user retains a saved model with unknown or unreadable operation declarations %s without guessing its purpose',
        async (metadata) => {
            const database = fixture();
            database
                .prepare('UPDATE models SET upstream_metadata = ?, model_id = ? WHERE id = 1')
                .run(metadata, 'text-embedding-custom-chat');
            expect(await getActiveModel()).toMatchObject({ id: 1 });
            expect((await listModelOptions()).map(({ id }) => id)).toEqual([1, 2]);
        }
    );

    it('user sees the new operation declaration replace the old purpose when refreshing an existing model', async () => {
        fixture();
        await persistRefreshedModels({
            providerId: 1,
            models: [
                {
                    id: 'same-model',
                    name: 'Default model',
                    capabilities: { operations: { image: {} } },
                },
            ],
        });
        expect(await getActiveModel()).toMatchObject({ id: 1 });
        await persistRefreshedModels({
            providerId: 1,
            models: [
                {
                    id: 'same-model',
                    name: 'Default model',
                    capabilities: { operations: { embedding: {} } },
                },
            ],
        });
        expect(await getActiveModel()).toBeNull();
        expect((await listModelOptions()).map(({ id }) => id)).toEqual([2]);
    });
});
