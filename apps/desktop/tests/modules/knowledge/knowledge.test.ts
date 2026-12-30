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

// 笔记只能由用户自己改写或清空；别人已经改过时，后写的人必须被拒绝而不是覆盖。
describe('user edits the note of a saved item', () => {
    it('user sees the edited note when the item is read again', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ body: '原话' }));

        const updated = await knowledge.updateNote(item.id, '回家再读', item.note);

        expect(updated.note).toBe('回家再读');
        expect((await knowledge.getItem(item.id)).note).toBe('回家再读');
        expect(countRows(database)).toBe(1);
    });

    it('user finds the item by a word that only the edited note contains', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(
            replyInput({ body: '讲量化部署', note: '旧笔记' })
        );

        await knowledge.updateNote(item.id, '先跑通 Q4 再调批大小', '旧笔记');

        const byNote = await knowledge.searchItems('调批大小');
        const byOldNote = await knowledge.searchItems('旧笔记');

        expect(byNote.map((found) => found.id)).toEqual([item.id]);
        expect(byOldNote).toEqual([]);
    });

    it('user keeps body, identity, saved time and original reference when editing', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(
            replyInput({
                body: '原话',
                body_origin: 'selection',
                content_hash: 'sha256:abc',
                author: '楼主甲',
                original_path: '/ originals/a.bin',
                original_mime: 'application/octet-stream',
                original_bytes: 12,
                original_sha256: 'a'.repeat(64),
                selector_kind: 'css',
                selector_value: '#post-58',
                note: null,
            })
        );
        const savedAt = database
            .prepare('SELECT saved_at FROM kb_item WHERE id = ?')
            .get(item.id) as { saved_at: string };
        database.prepare("UPDATE kb_item SET updated_at = '2020-01-01 00:00:00'").run();

        const updated = await knowledge.updateNote(item.id, '补一句', null);

        expect(updated.updated_at).not.toBe('2020-01-01 00:00:00');
        expect(updated.saved_at).toBe(savedAt.saved_at);
        expect(updated.body).toBe('原话');
        expect(updated.body_origin).toBe('selection');
        expect(updated.content_hash).toBe('sha256:abc');
        expect(updated.author).toBe('楼主甲');
        expect(updated.title).toBe(item.title);
        expect(updated.site_instance).toBe(item.site_instance);
        expect(updated.object_key).toBe(item.object_key);
        expect(updated.target_key).toBe(item.target_key);
        expect(updated.open_url).toBe(item.open_url);
        expect(updated.open_precision).toBe(item.open_precision);
        expect(updated.selector_kind).toBe('css');
        expect(updated.selector_value).toBe('#post-58');
        expect(updated.original_path).toBe('/ originals/a.bin');
        expect(updated.original_mime).toBe('application/octet-stream');
        expect(updated.original_bytes).toBe(12);
        expect(updated.original_sha256).toBe('a'.repeat(64));
    });

    it('user sees the note emptied when only spaces are typed', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: '要清掉的笔记' }));

        const cleared = await knowledge.updateNote(item.id, '  \n\t ', '要清掉的笔记');
        const reloaded = await knowledge.getItem(item.id);

        expect(cleared.note).toBeNull();
        expect(reloaded.note).toBeNull();
        expect(await knowledge.searchItems('要清掉的笔记')).toEqual([]);
    });

    it('user keeps the line breaks typed in the note', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput());

        const updated = await knowledge.updateNote(item.id, '第一行\n\n第二行  ', null);

        expect(updated.note).toBe('第一行\n\n第二行  ');
        expect((await knowledge.getItem(item.id)).note).toBe('第一行\n\n第二行  ');
    });

    it('user sees the note removed when the note is set to nothing', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: '只有笔记没有正文' }));

        const updated = await knowledge.updateNote(item.id, null, '只有笔记没有正文');

        expect(updated.note).toBeNull();
        expect(updated.body).toBeNull();
        expect((await knowledge.getItem(item.id)).note).toBeNull();
    });
});

// 旧的保存与导入把空白原样留在笔记里，那是读回来的值，不是「没有笔记」。
describe('user edits a note that an older save left blank', () => {
    it('user replaces the empty note the saved item carries', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: '' }));

        const updated = await knowledge.updateNote(item.id, '回家再读', item.note);

        expect(item.note).toBe('');
        expect(updated.note).toBe('回家再读');
        expect((await knowledge.getItem(item.id)).note).toBe('回家再读');
        expect(countRows(database)).toBe(1);
    });

    it('user replaces the spaces and line breaks the saved item carries', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: ' \n\t ' }));

        const updated = await knowledge.updateNote(item.id, '重点在第二段', item.note);

        expect(item.note).toBe(' \n\t ');
        expect(updated.note).toBe('重点在第二段');
        expect((await knowledge.getItem(item.id)).note).toBe('重点在第二段');
    });

    it('user sees the whitespace note removed when clearing it', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: ' \n\t ' }));

        const cleared = await knowledge.updateNote(item.id, null, item.note);
        const reloaded = await knowledge.getItem(item.id);

        expect(cleared.note).toBeNull();
        expect(reloaded.note).toBeNull();
        expect(countRows(database)).toBe(1);
    });

    it('user is refused when nothing was read but the note is made of spaces', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: ' \n\t ' }));

        const asNothing = knowledge.updateNote(item.id, '新笔记', null);

        await expect(asNothing).rejects.toMatchObject({ code: KnowledgeErrorCode.Conflict });

        expect((await knowledge.getItem(item.id)).note).toBe(' \n\t ');
    });

    it('user is refused when the spaces read differ from the stored spaces', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: ' \n\t ' }));

        const otherSpaces = knowledge.updateNote(item.id, '新笔记', '  ');

        await expect(otherSpaces).rejects.toMatchObject({ code: KnowledgeErrorCode.Conflict });

        expect((await knowledge.getItem(item.id)).note).toBe(' \n\t ');
    });

    it('user keeps the padding typed over a note made of spaces', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: '   ' }));

        const updated = await knowledge.updateNote(item.id, '\n先看结论\n', item.note);

        expect(updated.note).toBe('\n先看结论\n');
        expect((await knowledge.getItem(item.id)).note).toBe('\n先看结论\n');
    });
});

describe('user edits one note from two places at the same time', () => {
    it('user keeps one note when two editors both write the note they read as empty', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput());

        const raced = await Promise.allSettled([
            knowledge.updateNote(item.id, '甲的笔记', null),
            knowledge.updateNote(item.id, '乙的笔记', null),
        ]);
        const written = raced.filter((result) => result.status === 'fulfilled');
        const refused = raced.filter((result) => result.status === 'rejected');
        const stored = await knowledge.getItem(item.id);

        expect(written).toHaveLength(1);
        expect(refused).toHaveLength(1);
        expect(stored.note).toBe((written[0] as PromiseFulfilledResult<typeof stored>).value.note);
        expect(refused[0]).toMatchObject({
            status: 'rejected',
            reason: { code: KnowledgeErrorCode.Conflict },
        });
        expect(countRows(database)).toBe(1);
    });

    it('user is refused when the note changed after it was read', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: null }));

        await knowledge.updateNote(item.id, '甲先写', null);
        await expect(knowledge.updateNote(item.id, '乙后写', null)).rejects.toMatchObject({
            code: KnowledgeErrorCode.Conflict,
        });

        expect((await knowledge.getItem(item.id)).note).toBe('甲先写');
    });
});

describe('user edits a note whose item is gone', () => {
    it('user gets a missing error and no row comes back when the item was deleted', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: '删前的笔记' }));
        await knowledge.removeItem(item.id);

        const missing = knowledge.updateNote(item.id, '删后的笔记', '删前的笔记');

        await expect(missing).rejects.toMatchObject({ code: KnowledgeErrorCode.NotFound });

        expect(countRows(database)).toBe(0);
        expect(await knowledge.getItem(item.id).catch(() => null)).toBeNull();
    });
});

describe('user saves the same reply again after editing the note', () => {
    it('user keeps the edited note when a repeated browser save carries another note', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ body: '原话', note: null }));
        await knowledge.updateNote(item.id, '用户写的笔记', null);

        const again = await knowledge.saveItem(
            replyInput({ body: '改写过的正文', note: '浏览器带来的笔记' })
        );

        expect(again.created).toBe(false);
        expect(again.item.id).toBe(item.id);
        expect(again.item.note).toBe('用户写的笔记');
        expect(again.item.body).toBe('原话');
        expect(countRows(database)).toBe(1);
    });
});

describe('user edits a note with a value that is not a note', () => {
    it('user is refused when the item id or the note value is unusable', async () => {
        const database = openDatabase();
        routeQueriesTo(database);
        const knowledge = createKnowledgeModule();
        const { item } = await knowledge.saveItem(replyInput({ note: '保持不动' }));

        await expect(knowledge.updateNote('   ', '新笔记', null)).rejects.toMatchObject({
            code: KnowledgeErrorCode.InvalidInput,
        });
        const notText = knowledge.updateNote(item.id, 42 as unknown as string, null);
        const staleExpected = knowledge.updateNote(
            item.id,
            null,
            undefined as unknown as string | null
        );

        await expect(notText).rejects.toMatchObject({ code: KnowledgeErrorCode.InvalidInput });
        await expect(staleExpected).rejects.toMatchObject({
            code: KnowledgeErrorCode.InvalidInput,
        });

        expect((await knowledge.getItem(item.id)).note).toBe('保持不动');
        expect(countRows(database)).toBe(1);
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
