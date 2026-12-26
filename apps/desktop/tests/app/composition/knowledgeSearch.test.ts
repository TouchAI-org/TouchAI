import {
    closeTestDatabases,
    openMigratedDatabase,
    routeQueriesTo,
} from '@tests/database/sqliteHarness';
import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import { assembleSearchWindow } from '@/app/composition/search';
import { createKnowledgeModule } from '@/modules/knowledge/public';

const windows: ReturnType<typeof assembleSearchWindow>[] = [];
afterEach(() => {
    windows.splice(0).forEach((window) => window.dispose());
    closeTestDatabases();
});

async function savedSearch() {
    const database = openMigratedDatabase();
    routeQueriesTo(database);
    const knowledge = createKnowledgeModule();
    const { item } = await knowledge.saveItem({
        site_instance: 'linux.do',
        object_key: 'topic:1234',
        target_key: 'whole',
        title: 'Saved reply',
        open_url: 'https://linux.do/t/1234',
        body: 'Original passage',
        coverage: 'full',
        open_precision: 'exact',
    });
    const window = assembleSearchWindow();
    windows.push(window);
    return { database, knowledge, window, item };
}

describe('given the search window reads a saved item through its storage owner', () => {
    it('user keeps keyword results during a model status failure and regains semantic results once the host recovers', async () => {
        let available = false;
        mockTauriCommand('knowledge_model_status', () => {
            if (!available) throw new Error('status unavailable');
            return [{ id: 'granite-97m', active: true, installed: true }];
        });
        mockTauriCommand('knowledge_embed_texts', (payload) =>
            (payload as { texts: string[] }).texts.map(() => [1, 0])
        );
        mockTauriCommand('knowledge_index_load', () => null);
        mockTauriCommand('quick_search_search_shortcuts', () => ({
            shortcuts: [],
            files: [],
            total_files: 0,
            total_results: 0,
            next_offset: 0,
        }));
        const { window, item } = await savedSearch();
        const session = window.api.openFileSession();
        try {
            await session.search({ query: 'Original', intent: 'launcher' });
            expect(session.snapshot.items.map(({ result }) => result.id)).toContain(item.id);
            await flushPromises();
            available = true;
            await session.search({ query: '近义词', intent: 'launcher' });
            await flushPromises();
            await session.search({ query: '相关概念', intent: 'launcher' });
            expect(session.snapshot.items.map(({ result }) => result.id)).toContain(item.id);
        } finally {
            session.dispose();
        }
    });

    it('user deletes a saved item and receives an unavailable result when attempting to read it again', async () => {
        const { knowledge, window, item } = await savedSearch();
        expect((await window.api.readKnowledge(item.id))?.body).toBe('Original passage');
        await knowledge.removeItem(item.id);
        expect(await window.api.readKnowledge(item.id)).toBeNull();
    });

    it('user encounters a storage failure and can distinguish it from a missing item and retry after recovery', async () => {
        const { database, window, item } = await savedSearch();
        routeQueriesTo(database, {
            beforeQuery: () => {
                throw new Error('storage unavailable');
            },
        });
        await expect(window.api.readKnowledge(item.id)).rejects.toThrow();
        routeQueriesTo(database);
        expect((await window.api.readKnowledge(item.id))?.body).toBe('Original passage');
    });
});
