import {
    closeTestDatabases,
    openMigratedDatabase,
    routeQueriesTo,
} from '@tests/database/sqliteHarness';
import { afterEach, describe, expect, it } from 'vitest';

import { createModelAdministration } from '@/modules/models';

afterEach(closeTestDatabases);

function fixture() {
    const database = openMigratedDatabase();
    routeQueriesTo(database);
    database.exec(`
        INSERT INTO providers (id, name, driver, api_endpoint, logo)
        VALUES (1, 'Fixture', 'openai-compatible', 'https://fixture.invalid', 'openai');
        INSERT INTO models (
            id, provider_id, name, model_id, is_default, is_custom_metadata,
            attachment, reasoning, reasoning_options, tool_call, open_weights,
            modalities, context_limit, upstream_metadata
        ) VALUES (
            1, 1, 'My display name', 'fixture-model', 1, 1,
            0, 1, '[{"type":"effort","values":["high"]}]', 0, 1,
            '{"input":["text"],"output":["text"]}', 9, null
        );
        INSERT INTO llm_metadata (model_id, name, modalities, reasoning, tool_call, "limit")
        VALUES ('fixture-model', 'Catalog name', '{"input":["text"],"output":["text"]}',
                1, 1, '{"context":128000,"output":32000}');
        INSERT INTO llm_metadata_aliases (alias, model_id)
        VALUES ('fixture-model', 'fixture-model');
    `);
    database.prepare('UPDATE models SET upstream_metadata = ? WHERE id = 1').run(
        JSON.stringify({
            attachment: 1,
            reasoning: 0,
            context_limit: 400_000,
            modalities: JSON.stringify({
                input: ['text', 'image', 'audio'],
                output: ['text'],
            }),
        })
    );
    return {
        database,
        api: createModelAdministration(),
        saved: () => database.prepare('SELECT * FROM models WHERE id = 1').get(),
    };
}

describe('given a model with manually overridden capabilities', () => {
    it('user previews upstream defaults without changing the saved model', async () => {
        const state = fixture();
        const before = state.saved();

        const defaults = await state.api.previewModelMetadata({ id: 1, modelId: 'fixture-model' });

        expect(defaults).toMatchObject({
            name: 'My display name',
            model_id: 'fixture-model',
            is_default: 1,
            is_custom_metadata: 0,
            attachment: 1,
            reasoning: 0,
            reasoning_options: null,
            tool_call: 1,
            open_weights: 0,
            context_limit: 400_000,
            output_limit: 32_000,
        });
        expect(state.saved()).toEqual(before);
    });

    it('user saves restored defaults with their name and receives later upstream changes again', async () => {
        const state = fixture();

        await state.api.updateModel({
            id: 1,
            modelPatch: { name: 'Renamed', is_custom_metadata: 0 },
        });

        expect(state.saved()).toMatchObject({
            name: 'Renamed',
            model_id: 'fixture-model',
            is_default: 1,
            is_custom_metadata: 0,
            attachment: 1,
            reasoning: 0,
            reasoning_options: null,
            tool_call: 1,
            open_weights: 0,
            context_limit: 400_000,
            output_limit: 32_000,
            modalities: '{"input":["text","image","audio"],"output":["text"]}',
        });
        await state.api.persistRefreshedModels({
            providerId: 1,
            models: [{ id: 'fixture-model', name: 'Upstream', capabilities: { toolCall: false } }],
        });
        expect(state.saved()).toMatchObject({ name: 'Renamed', tool_call: 0 });
    });

    it('user keeps manual capabilities during refresh and restores the latest upstream declaration', async () => {
        const state = fixture();
        await state.api.persistRefreshedModels({
            providerId: 1,
            models: [
                { id: 'fixture-model', name: 'Upstream', capabilities: { attachment: false } },
            ],
        });
        expect(state.saved()).toMatchObject({
            is_custom_metadata: 1,
            reasoning: 1,
            context_limit: 9,
        });
        await state.api.updateModel({ id: 1, modelPatch: { is_custom_metadata: 0 } });
        expect(state.saved()).toMatchObject({ attachment: 0, reasoning: 0 });
    });

    it('user restores a changed model ID without inheriting the previous model declarations', async () => {
        const state = fixture();
        const defaults = await state.api.previewModelMetadata({ id: 1, modelId: 'unknown-model' });
        expect(defaults).toMatchObject({
            model_id: 'unknown-model',
            upstream_metadata: null,
            context_limit: null,
            reasoning: 0,
            attachment: 0,
            modalities: null,
        });
        await state.api.updateModel({
            id: 1,
            modelPatch: { model_id: 'unknown-model', is_custom_metadata: 0 },
        });
        expect(state.saved()).toMatchObject({
            model_id: 'unknown-model',
            is_custom_metadata: 0,
            upstream_metadata: null,
            context_limit: null,
            reasoning_options: null,
            reasoning: 0,
            attachment: 0,
            tool_call: 0,
            open_weights: 0,
            modalities: null,
        });
    });

    it('user restores only the new model declarations after saving a different model ID', async () => {
        const state = fixture();
        await state.api.updateModel({ id: 1, modelPatch: { model_id: 'other-model' } });

        expect(state.saved()).toMatchObject({
            model_id: 'other-model',
            is_custom_metadata: 1,
            upstream_metadata: null,
        });
        const defaults = await state.api.previewModelMetadata({ id: 1, modelId: 'other-model' });
        expect(defaults).toMatchObject({ reasoning: 0, attachment: 0, context_limit: null });
    });

    it('user keeps the full saved model when restoring fails and can explicitly retry', async () => {
        const state = fixture();
        const before = state.saved();
        state.database.exec(`CREATE TEMP TRIGGER reject_reset BEFORE UPDATE ON models
            WHEN NEW.is_custom_metadata = 0
            BEGIN SELECT RAISE(ABORT, 'fixture reset rejected'); END;`);

        await expect(
            state.api.updateModel({ id: 1, modelPatch: { name: 'Renamed', is_custom_metadata: 0 } })
        ).rejects.toMatchObject({ cause: { message: 'fixture reset rejected' } });
        expect(state.saved()).toEqual(before);
        state.database.exec('DROP TRIGGER reject_reset');
        await state.api.updateModel({ id: 1, modelPatch: { is_custom_metadata: 0 } });
        expect(state.saved()).toMatchObject({ name: 'My display name', reasoning: 0 });
    });

    it('user is told when the model was deleted before a reset preview or save', async () => {
        const state = fixture();
        await state.api.deleteModel({ id: 1 });
        await expect(
            state.api.previewModelMetadata({ id: 1, modelId: 'fixture-model' })
        ).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
        await expect(
            state.api.updateModel({ id: 1, modelPatch: { is_custom_metadata: 0 } })
        ).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
    });
});
