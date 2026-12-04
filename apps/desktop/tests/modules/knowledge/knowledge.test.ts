import type { DatabaseSync as SqliteDatabase } from 'node:sqlite';

import {
    insertKnowledgeItemIfAbsent,
    searchKnowledgeItems,
} from '@database/queries/knowledgeItems';
import {
    closeTestDatabases,
    openMigratedDatabase,
    routeQueriesTo,
} from '@tests/database/sqliteHarness';
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import {
    createKnowledgeModule,
    createKnowledgeSemanticReader,
    type KnowledgeCoverage,
    KnowledgeErrorCode,
    type KnowledgeItemInput,
    type KnowledgeOpenPrecision,
} from '@/modules/knowledge/public';

/**
 * 资料行是搜索、回源与引用的唯一真相源。重复保存多出一行，或者删除后接回旧行，
 * 都会让用户看到两条同样的资料或一条被悄悄改写的笔记。
 */
function openDatabase(): SqliteDatabase {
    return openMigratedDatabase();
}

function countRows(database: SqliteDatabase): number {
    const row = database.prepare('SELECT count(*) AS count FROM kb_item').get() as {
        count: number;
    };
    return row.count;
}

function replyInput(overrides: Partial<KnowledgeItemInput> = {}): KnowledgeItemInput {
    return {
        site_instance: 'linux.do',
        object_key: 'topic:1234',
        target_key: 'reply:58/whole',
        title: '如何在低配电脑上跑本地模型',
        coverage: 'full',
        open_url: 'https://linux.do/t/topic/1234/5',
        open_precision: 'exact',
        ...overrides,
    };
}

afterEach(() => {
    closeTestDatabases();
});

describe('user saves the same reply twice', () => {
    it('user saves a reply before inference finishes and can later find it by meaning without triggering a rebuild', async () => {
        routeQueriesTo(openDatabase());
        const knowledge = createKnowledgeModule();
        const inference = Promise.withResolvers<void>();
        let indexed: string[] = [];
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: () => knowledge.listItems(),
            embed: async (_model, texts) => {
                await inference.promise;
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => null,
            saveIndex: async (_model, index) => {
                indexed = index.chunks.map((chunk) => chunk.itemId);
            },
        });
        try {
            await reader.warm();
            const { item, created } = await knowledge.saveItem(replyInput({ body: '离线分词' }));
            expect(created).toBe(true);
            expect(indexed).toEqual([]);
            inference.resolve();
            await flushPromises();
            expect(indexed).toEqual([item.id]);
            const hits = await reader.search('文本处理', 10, new AbortController().signal);
            expect(hits.map((hit) => hit.id)).toEqual([item.id]);
        } finally {
            inference.resolve();
            reader.dispose();
        }
    });

    it('user removes a saved reply and its semantic result disappears without restarting the search window', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ body: '原话' }));
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: () => knowledge.listItems(),
            embed: async (_model, texts) => texts.map(() => [1, 0]),
            loadIndex: async () => null,
            saveIndex: async () => {},
        });
        try {
            await reader.warm();
            expect(
                (await reader.search('原话', 10, new AbortController().signal)).map((hit) => hit.id)
            ).toEqual([item.id]);
            await knowledge.removeItem(item.id);
            expect(await reader.search('原话', 10, new AbortController().signal)).toEqual([]);
            await reader.warm();
        } finally {
            reader.dispose();
        }
    });
    it('user keeps one row with the first note when the same reply is saved again', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        const first = await knowledge.saveItem(replyInput({ note: '第一次的笔记', body: '原话' }));
        const second = await knowledge.saveItem(
            replyInput({ note: '第二次的笔记', body: '改写过的正文' })
        );

        expect(first.created).toBe(true);
        expect(second.created).toBe(false);
        expect(second.item.id).toBe(first.item.id);
        expect(second.item.note).toBe('第一次的笔记');
        expect(second.item.body).toBe('原话');
        expect(countRows(database)).toBe(1);
    });

    it('user keeps one row when two saves for the same reply race on the insert', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const first = await knowledge.saveItem(replyInput({ note: '先到的笔记' }));

        const raced = await insertKnowledgeItemIfAbsent({
            ...replyInput({ note: '后到的笔记' }),
            id: 'race-loser',
        });
        const search = await searchKnowledgeItems('先到的笔记');

        expect(raced.created).toBe(false);
        expect(raced.item.id).toBe(first.item.id);
        expect(raced.item.note).toBe('先到的笔记');
        expect(countRows(database)).toBe(1);
        expect(search.map((item) => item.id)).toEqual([first.item.id]);
    });
});

describe('user saves two moments of the same video', () => {
    it('user gets two rows when 150000 ms and 220000 ms of one video are saved', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        const first = await knowledge.saveItem(
            replyInput({
                site_instance: 'youtube',
                object_key: 'video:dQw4w9WgXcQ',
                target_key: 'time:150000',
                open_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=150s',
            })
        );
        const second = await knowledge.saveItem(
            replyInput({
                site_instance: 'youtube',
                object_key: 'video:dQw4w9WgXcQ',
                target_key: 'time:220000',
                open_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=220s',
            })
        );

        expect(second.created).toBe(true);
        expect(second.item.id).not.toBe(first.item.id);
        expect(countRows(database)).toBe(2);
    });
});

describe('user searches saved knowledge', () => {
    it('user finds a saved item by its title, body, note, author and source url', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        const saved = await knowledge.saveItem(
            replyInput({
                title: '显存不够时怎么办',
                author: '楼主甲',
                body: '把模型量化到 Q4 就能跑起来',
                note: '回家试试',
                open_url: 'https://linux.do/t/topic-4242/7',
            })
        );
        await knowledge.saveItem(
            replyInput({
                title: '完全无关的主题',
                author: '其他人',
                body: '这里没有要找的词',
                note: null,
                open_url: 'https://linux.do/t/topic-9000/1',
                object_key: 'topic:9000',
                target_key: 'topic/whole',
            })
        );

        for (const query of ['显存不够', 'Q4 就能跑', '回家试试', '楼主甲', 'topic-4242']) {
            const found = await knowledge.searchItems(query);
            expect(found.map((item) => item.id)).toEqual([saved.item.id]);
        }
    });

    it('user sees the most recently saved items when the query is blank', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        const older = await knowledge.saveItem(replyInput({ object_key: 'topic:1' }));
        const newer = await knowledge.saveItem(
            replyInput({ object_key: 'topic:2', target_key: 'reply:9/whole' })
        );
        // Save order within one second is not observable on its own, so pin the timestamps.
        const stampSavedAt = database.prepare('UPDATE kb_item SET saved_at = ? WHERE id = ?');
        stampSavedAt.run('2026-01-01 00:00:01', older.item.id);
        stampSavedAt.run('2026-01-01 00:00:02', newer.item.id);

        const found = await knowledge.searchItems('   ');

        expect(found.map((item) => item.id)).toEqual([newer.item.id, older.item.id]);
    });
});

describe('user searches with characters that look like wildcards', () => {
    it('user matches a percent sign literally when the query contains 100%', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        const percent = await knowledge.saveItem(replyInput({ title: '折扣 100% 可用' }));
        await knowledge.saveItem(replyInput({ object_key: 'topic:2000', title: '折扣 1000 可用' }));

        const found = await knowledge.searchItems('100%');

        expect(found.map((item) => item.id)).toEqual([percent.item.id]);
    });

    it('user matches an underscore literally when the query contains a_b', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        const underscore = await knowledge.saveItem(replyInput({ title: '版本 a_b' }));
        await knowledge.saveItem(replyInput({ object_key: 'topic:3000', title: '版本 axb' }));

        const found = await knowledge.searchItems('a_b');

        expect(found.map((item) => item.id)).toEqual([underscore.item.id]);
    });
});

describe('user deletes a saved item and saves it again', () => {
    it('user gets a new item id when the same reply is saved after deletion', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        const first = await knowledge.saveItem(replyInput({ note: '旧笔记' }));
        const removed = await knowledge.removeItem(first.item.id);
        const second = await knowledge.saveItem(replyInput({ note: '新笔记' }));

        expect(removed).toBe(true);
        expect(second.created).toBe(true);
        expect(second.item.id).not.toBe(first.item.id);
        expect(second.item.note).toBe('新笔记');
        expect(countRows(database)).toBe(1);
    });
});

describe('user reads an item that is not stored', () => {
    it('user gets nothing back when an unknown item is read', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        await expect(knowledge.getItem('missing-id')).rejects.toMatchObject({
            code: KnowledgeErrorCode.NotFound,
        });
    });
});

describe('user saves an item that is not allowed', () => {
    it('user is refused when a required field is blank', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        await expect(knowledge.saveItem(replyInput({ title: '   ' }))).rejects.toMatchObject({
            code: KnowledgeErrorCode.InvalidInput,
        });
        await expect(knowledge.saveItem(replyInput({ open_url: '' }))).rejects.toMatchObject({
            code: KnowledgeErrorCode.InvalidInput,
        });
        expect(countRows(database)).toBe(0);
    });

    it('user is refused when the coverage is not pointer, excerpt or full', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        await expect(
            knowledge.saveItem(replyInput({ coverage: 'summary' as KnowledgeCoverage }))
        ).rejects.toMatchObject({ code: KnowledgeErrorCode.UnsupportedCoverage });
        expect(countRows(database)).toBe(0);
    });

    it('user is refused when the open precision is neither exact nor parent', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();

        await expect(
            knowledge.saveItem(replyInput({ open_precision: 'section' as KnowledgeOpenPrecision }))
        ).rejects.toMatchObject({ code: KnowledgeErrorCode.UnsupportedOpenPrecision });
        expect(countRows(database)).toBe(0);
    });
});
