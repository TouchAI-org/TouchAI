import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { createKnowledgeSearchProvider } from '@/modules/search';

import type { KnowledgeItemSnapshot } from '../../../src/modules/knowledge/contracts';
import {
    buildKnowledgeSemanticIndex,
    createKnowledgeSemanticReader,
    fuseKnowledgeEntries,
    searchKnowledgeSemantic,
} from '../../../src/modules/knowledge/semantic';
import { encodeKnowledgeSemanticIndex } from '../../../src/modules/knowledge/semanticCodec';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

describe('given semantic indexing runs beside keyword search', () => {
    it('user deletes the last item during a cache write and its saved text disappears without a search', async () => {
        const writing = deferred<void>();
        let items = [item('a', '保存的内容', '需要移除的原句')];
        let stored: Uint8Array | null = null;
        let writtenIds: string[] = [];
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => items,
            embed: async (_model, texts) => texts.map(() => [1, 0]),
            loadIndex: async () => stored,
            saveIndex: async (_model, index) => {
                if (index.chunks.length) await writing.promise;
                writtenIds = index.chunks.map((chunk) => chunk.itemId);
                stored = encodeKnowledgeSemanticIndex(index);
            },
        });
        try {
            const warming = reader.warm().catch(() => undefined);
            await flushPromises();
            items = [];
            reader.invalidate();
            writing.resolve();
            await warming;
            await flushPromises();
            expect(writtenIds).toEqual([]);
            expect(new TextDecoder().decode(stored ?? new Uint8Array())).not.toContain(
                '需要移除的原句'
            );
        } finally {
            writing.resolve();
            reader.dispose();
        }
    });

    it('user saves repeatedly during an inference batch and only the latest outstanding corpus is indexed', async () => {
        const inference = deferred<void>();
        let items = [item('a', '第一条', '正文')];
        let active = 0;
        let peak = 0;
        let published: string[] = [];
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => items,
            embed: async (_model, texts) => {
                active++;
                peak = Math.max(peak, active);
                try {
                    await inference.promise;
                    return texts.map(() => [1, 0]);
                } finally {
                    active--;
                }
            },
            loadIndex: async () => null,
            saveIndex: async (_model, index) => {
                published = index.chunks.map((chunk) => chunk.itemId);
            },
        });
        try {
            const first = reader.warm().catch(() => undefined);
            await flushPromises();
            items = [...items, item('b', '第二条', '正文')];
            reader.invalidate();
            const second = reader.warm().catch(() => undefined);
            await flushPromises();
            items = [...items, item('c', '第三条', '正文')];
            reader.invalidate();
            const third = reader.warm();
            await flushPromises();
            inference.resolve();
            await Promise.all([first, second, third]);
            expect(peak).toBe(1);
            expect(published).toEqual(['a', 'b', 'c']);
        } finally {
            inference.resolve();
            reader.dispose();
        }
    });

    it('user searches a collection of links without running query inference until a passage is saved', async () => {
        const textsSent: string[] = [];
        let items = [item('link', '链接', '')];
        let stored: Uint8Array | null = null;
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => items,
            embed: async (_model, texts) => {
                textsSent.push(...texts);
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => stored,
            saveIndex: async (_model, index) => {
                stored = encodeKnowledgeSemanticIndex(index);
            },
        });
        try {
            await reader.warm();
            expect(await reader.search('宠物', 10, new AbortController().signal)).toEqual([]);
            expect(textsSent).toEqual([]);
            items = [...items, item('a', '养猫', '猫粮')];
            reader.invalidate();
            await reader.warm();
            const hits = await reader.search('宠物', 10, new AbortController().signal);
            expect(hits.map((hit) => hit.id)).toEqual(['a']);
        } finally {
            reader.dispose();
        }
    });

    it('user searches while the model is building and immediately receives saved keyword matches', async () => {
        const inference = deferred<number[][]>();
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => [item('a', '养猫', '猫粮怎么选')],
            embed: async () => inference.promise,
            loadIndex: async () => null,
            saveIndex: async () => {},
        });
        const warming = reader.warm();
        const keyword = {
            id: 'a',
            title: '养猫',
            openUrl: 'https://linux.do/t/a',
            siteInstance: 'linux.do',
            savedAt: '2026-12-01',
        };
        const provider = createKnowledgeSearchProvider({ search: async () => [keyword] }, reader);
        let visible: string[] | undefined;
        const searching = provider
            .search({
                query: '猫',
                intent: 'launcher',
                limit: 10,
                epoch: 1,
                signal: new AbortController().signal,
            })
            .then((page) => {
                visible = page.items.map((row) => row.id);
            });
        await flushPromises();
        const whileBuilding = visible;
        inference.resolve([[1, 0]]);
        await Promise.all([warming, searching]);
        expect(whileBuilding).toEqual(['a']);
    });

    it('user deletes an item while a semantic query is running and never receives the deleted result', async () => {
        const inference = deferred<number[][]>();
        let querying = false;
        let items = [item('a', '养猫', '猫粮怎么选')];
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => items,
            embed: async (_model, texts) =>
                querying ? inference.promise : texts.map(() => [1, 0]),
            loadIndex: async () => null,
            saveIndex: async () => {},
        });
        await reader.warm();
        querying = true;
        const searching = reader.search('猫', 10, new AbortController().signal);
        await flushPromises();
        items = [];
        reader.invalidate();
        inference.resolve([[1, 0]]);
        expect(await searching).toEqual([]);
    });

    it('user removes an item during indexing and its obsolete batch is never published to disk', async () => {
        const inference = deferred<number[][]>();
        const published: string[][] = [];
        let items = [item('a', '养猫', '猫粮怎么选')];
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => items,
            embed: async () => inference.promise,
            loadIndex: async () => null,
            saveIndex: async (_model, index) => {
                published.push(index.chunks.map((chunk) => chunk.itemId));
            },
        });
        const warming = reader.warm().catch(() => undefined);
        await flushPromises();
        items = [];
        reader.invalidate();
        inference.resolve([[1, 0]]);
        await warming;
        await reader.warm();
        expect(published.flat()).not.toContain('a');
    });

    it('user searches after query inference fails and still receives the saved keyword match', async () => {
        let failQuery = false;
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => [item('a', '养猫', '猫粮怎么选')],
            embed: async (_model, texts) => {
                if (failQuery) throw new Error('model unavailable');
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => null,
            saveIndex: async () => {},
        });
        await reader.warm();
        failQuery = true;
        const provider = createKnowledgeSearchProvider(
            {
                search: async () => [
                    {
                        id: 'a',
                        title: '养猫',
                        openUrl: 'https://linux.do/t/a',
                        siteInstance: 'linux.do',
                        savedAt: '2026-12-01',
                    },
                ],
            },
            reader
        );
        const page = await provider.search({
            query: '猫',
            intent: 'launcher',
            limit: 10,
            epoch: 1,
            signal: new AbortController().signal,
        });
        expect(page.items.map((row) => row.id)).toEqual(['a']);
    });
});

function item(id: string, title: string, body: string): KnowledgeItemSnapshot {
    return {
        id,
        site_instance: 'linux.do',
        object_key: `topic:${id}`,
        target_key: 'whole',
        title,
        author: null,
        body,
        body_origin: null,
        content_hash: null,
        note: null,
        coverage: 'full',
        open_url: `https://linux.do/t/${id}`,
        open_precision: 'exact',
        selector_kind: null,
        selector_value: null,
        original_path: null,
        original_mime: null,
        original_bytes: null,
        original_sha256: null,
        saved_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
    };
}

const embedder = {
    async embed(texts: readonly string[]) {
        return texts.map((text) => (text.includes('猫') ? [1, 0] : [0, 1]));
    },
};

describe('user searches saved items by meaning', () => {
    it('user gets the closest saved item even when the exact word differs', async () => {
        const index = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [item('a', '养猫', '猫粮怎么选'), item('b', '养狗', '狗粮怎么选')],
            embedder,
            () => '2026-12-01T00:00:00.000Z'
        );
        expect(index.dimension).toBe(2);
        expect(index.chunks.length).toBe(2);
        const hits = searchKnowledgeSemantic(index, [1, 0]);
        expect(hits.map((hit) => hit.entry.id)).toEqual(['a', 'b']);
        expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
    });

    it('user gets one row per item when lexical and semantic lists overlap', () => {
        const lexical = [item('a', 'A', ''), item('b', 'B', '')];
        const semantic = [item('b', 'B', ''), item('c', 'C', '')];
        expect(fuseKnowledgeEntries(lexical, semantic).map((entry) => entry.id)).toEqual([
            'b',
            'a',
            'c',
        ]);
    });
});

describe('user reopens the app and searches without re-embedding every saved item', () => {
    it('user reopens an empty library after interruption and its old cached passage is cleared', async () => {
        let stored: Uint8Array | null = encodeKnowledgeSemanticIndex(
            await buildKnowledgeSemanticIndex(
                'granite-97m',
                [item('a', '旧资料', '旧正文')],
                embedder
            )
        );
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => [],
            embed: async () => {
                throw new Error('empty library must not call the model');
            },
            loadIndex: async () => stored,
            saveIndex: async (_model, index) => {
                stored = index.chunks.length ? encodeKnowledgeSemanticIndex(index) : null;
            },
        });
        try {
            await reader.warm();
            expect(stored).toBeNull();
            expect(await reader.search('旧资料', 10, new AbortController().signal)).toEqual([]);
        } finally {
            reader.dispose();
        }
    });

    it('user gets semantic rows from the saved index and only embeds the query', async () => {
        let itemCalls = 0;
        let queryCalls = 0;
        const saved = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [item('a', '养猫', '猫粮怎么选')],
            {
                async embed(texts) {
                    itemCalls += 1;
                    return texts.map(() => [1, 0]);
                },
            }
        );
        const bytes = encodeKnowledgeSemanticIndex(saved);
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => [item('a', '养猫', '猫粮怎么选')],
            async embed(_modelId, texts) {
                queryCalls += 1;
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => bytes,
            saveIndex: async () => undefined,
        });
        await reader.warm();
        const entries = await reader.search('猫', 10, new AbortController().signal);
        expect(entries.map((entry) => entry.id)).toEqual(['a']);
        expect(queryCalls).toBe(1);
        expect(itemCalls).toBe(1);
    });

    it('user does not re-embed unchanged chunks when rebuilding', async () => {
        let calls = 0;
        const embedder = {
            async embed(texts: readonly string[]) {
                calls += 1;
                return texts.map(() => [1, 0]);
            },
        };
        const first = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [item('a', '养猫', '猫粮怎么选')],
            embedder
        );
        const before = calls;
        const second = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [item('a', '养猫', '猫粮怎么选')],
            embedder,
            undefined,
            first
        );
        expect(calls).toBe(before);
        expect(second.chunks.map((chunk) => chunk.vector)).toEqual(
            first.chunks.map((chunk) => chunk.vector)
        );
    });
});
