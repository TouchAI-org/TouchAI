import { recordUpstreamModelMetadata, setDefaultModel } from '@database/queries/models';
import type { InvokeArgs } from '@tauri-apps/api/core';
import { getTauriInvokeCalls, interceptTauriInvoke } from '@tests/utils/tauri';
import { afterEach, describe, expect, it } from 'vitest';

import { closeTestDatabases, openMigratedDatabase, routeQueriesTo } from './sqliteHarness';

afterEach(closeTestDatabases);

function getRequest(payload: InvokeArgs | undefined) {
    return (payload as { request?: { sql: string; params?: unknown[]; method: string } })?.request;
}

describe('when the app changes which model is in use', () => {
    it('user given a disabled provider when selecting its default directly then receives a stable refusal and retains the saved default', async () => {
        const database = openMigratedDatabase();
        routeQueriesTo(database);
        database.exec(`INSERT INTO providers (id, name, driver, api_endpoint, logo, enabled)
            VALUES (1, 'Enabled', 'openai', 'https://enabled.invalid', 'openai', 1),
                (2, 'Disabled', 'openai', 'https://disabled.invalid', 'openai', 0);
            INSERT INTO models (id, provider_id, name, model_id, is_default)
            VALUES (1, 1, 'Current', 'current', 1), (2, 2, 'Other', 'other', 0);`);
        await expect(setDefaultModel({ modelId: 2 })).rejects.toMatchObject({
            code: 'PROVIDER_DISABLED',
        });
        expect(database.prepare('SELECT id FROM models WHERE is_default = 1').all()).toEqual([
            { id: 1 },
        ]);
        database.exec('UPDATE providers SET enabled = 1 WHERE id = 2');
        await setDefaultModel({ modelId: 2 });
        expect(database.prepare('SELECT id FROM models WHERE is_default = 1').all()).toEqual([
            { id: 2 },
        ]);
    });

    it('user given an unknown model when selecting it as default then receives a stable missing model refusal without clearing saved flags', async () => {
        const database = openMigratedDatabase();
        routeQueriesTo(database);
        await expect(setDefaultModel({ modelId: 123 })).rejects.toMatchObject({
            code: 'MODEL_NOT_FOUND',
        });
        expect(database.prepare('SELECT count(*) AS count FROM models').get()).toEqual({
            count: 0,
        });
    });

    it('user gets exactly one default model after switching', async () => {
        interceptTauriInvoke((call) => {
            if (call.cmd === 'database_tx_begin') {
                return 'tx_issue_72';
            }

            if (call.cmd === 'database_tx_commit' || call.cmd === 'database_tx_rollback') {
                return undefined;
            }

            if (call.cmd === 'database_tx_query') {
                const request = getRequest(call.payload);

                if (request?.method === 'get') {
                    return {
                        rows: [{ id: 211, enabled: 1, provider_name: 'OpenAI' }],
                        rowsAffected: 0,
                        lastInsertId: null,
                    };
                }

                if (request?.sql.toLowerCase().includes('case when')) {
                    throw new Error(
                        `Failed query: ${request.sql} params: ${(request.params ?? []).join(',')}`
                    );
                }

                return { rows: [], rowsAffected: 1, lastInsertId: null };
            }

            return undefined;
        });

        await expect(setDefaultModel({ modelId: 211 })).resolves.toBeUndefined();

        const updateQueries = getTauriInvokeCalls('database_tx_query')
            .map((call) => getRequest(call.payload))
            .filter((request) => request?.method === 'run');

        expect(updateQueries).toHaveLength(2);
        expect(updateQueries.map((request) => request?.sql.toLowerCase())).toEqual([
            expect.stringContaining(
                'update "models" set "is_default" = ? where "models"."is_default" = ?'
            ),
            expect.stringContaining('update "models" set "is_default" = ? where "models"."id" = ?'),
        ]);
        expect(updateQueries.map((request) => request?.params)).toEqual([
            [0, 1],
            [1, 211],
        ]);
    });

    it('user keeps their own model edits while refreshing a provider', async () => {
        const database = openMigratedDatabase();
        routeQueriesTo(database);
        database.exec(`INSERT INTO providers (id, name, driver, api_endpoint, logo)
            VALUES (7, 'Fixture', 'openai', 'https://fixture.invalid', 'openai'),
                   (8, 'Other', 'openai', 'https://other.invalid', 'openai');
            INSERT INTO models (id, provider_id, name, model_id, context_limit,
                                reasoning, is_custom_metadata, upstream_metadata)
            VALUES (1, 7, 'Custom', 'group/auto-gpt-5-6-sol', 9, 0, 1, '{"tool_call":1}'),
                   (2, 8, 'Other', 'group/auto-gpt-5-6-sol', 12, 0, 0, null);`);

        await expect(
            recordUpstreamModelMetadata({
                providerId: 7,
                entries: [
                    {
                        model_id: 'group/auto-gpt-5-6-sol',
                        metadata: { context_limit: 400_000, reasoning: 1 },
                    },
                ],
            })
        ).resolves.toBeUndefined();

        const rows = database
            .prepare(
                'SELECT context_limit, reasoning, is_custom_metadata, upstream_metadata FROM models ORDER BY id'
            )
            .all();
        expect(rows[0]).toMatchObject({ context_limit: 9, reasoning: 0, is_custom_metadata: 1 });
        expect(JSON.parse(String(rows[0]?.upstream_metadata))).toEqual({
            tool_call: 1,
            context_limit: 400_000,
            reasoning: 1,
        });
        expect(rows[1]).toEqual({
            context_limit: 12,
            reasoning: 0,
            is_custom_metadata: 0,
            upstream_metadata: null,
        });
    });

    it('user gets no upstream record written when the provider declares nothing', async () => {
        interceptTauriInvoke((call) => {
            if (call.cmd === 'database_query') {
                return { rows: [], rowsAffected: 1, lastInsertId: null };
            }

            return undefined;
        });

        await expect(
            recordUpstreamModelMetadata({ providerId: 7, entries: [] })
        ).resolves.toBeUndefined();

        expect(getTauriInvokeCalls('database_query')).toHaveLength(0);
    });
});
