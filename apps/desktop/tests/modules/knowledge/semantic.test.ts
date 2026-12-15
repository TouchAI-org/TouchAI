import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { createKnowledgeSearchProvider } from '@/modules/search';

import type { KnowledgeItemSnapshot } from '../../../src/modules/knowledge/contracts';
import { knowledgeFingerprint } from '../../../src/modules/knowledge/indexing';
import {
    buildKnowledgeSemanticIndex,
    createKnowledgeSemanticReader,
    fuseKnowledgeEntries,
    knowledgeIndexMatchesCorpus,
    searchKnowledgeSemantic,
    subscribeKnowledgeIndex,
} from '../../../src/modules/knowledge/semantic';
import {
    decodeKnowledgeSemanticIndex,
    encodeKnowledgeSemanticIndex,
} from '../../../src/modules/knowledge/semanticCodec';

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

    it('user reopens an interrupted build and a saved passage of a deleted item stays unserved', async () => {
        const corpus = [item('a', '养猫', '猫粮怎么选'), item('b', '养狗', '狗粮怎么选')];
        const checkpoint = await buildKnowledgeSemanticIndex(
            'granite-97m',
            corpus,
            embedder,
            () => '2026-12-01T00:00:00.000Z'
        );
        const published: string[][] = [];
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => [corpus[0]!],
            embed: async (_model, texts) => embedder.embed(texts),
            loadIndex: async () => encodeKnowledgeSemanticIndex(checkpoint),
            saveIndex: async (_model, index) => {
                published.push(index.chunks.map((chunk) => chunk.itemId));
            },
        });
        try {
            await reader.warm();
            const hits = await reader.search('狗', 10, new AbortController().signal);
            expect(hits.map((hit) => hit.id)).not.toContain('b');
            expect(published.at(-1)).not.toContain('b');
        } finally {
            reader.dispose();
        }
    });

    it('user edits an item while its batch is in flight and the published passage is the saved text', async () => {
        const gate = deferred<void>();
        let body = '猫粮怎么选';
        let firstBatch = true;
        let published: string[] = [];
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => [item('a', '养猫', body)],
            embed: async (_model, texts) => {
                if (firstBatch) {
                    firstBatch = false;
                    await gate.promise;
                }
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => null,
            saveIndex: async (_model, index) => {
                published = index.chunks.map((chunk) => chunk.text);
            },
        });
        try {
            const warming = reader.warm();
            await flushPromises();
            body = '猫粮怎么选以及多久换一次';
            gate.resolve();
            await warming;
            expect(reader.progress().phase).toBe('ready');
            // Stored passages carry the title prefix, so the saved text is checked as a suffix.
            expect(published.every((text) => text.endsWith(body))).toBe(true);
        } finally {
            gate.resolve();
            reader.dispose();
        }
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

    it('user pauses background indexing and nothing continues until they resume it', async () => {
        let embedded = 0;
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () =>
                Array.from({ length: 40 }, (_, index) => item(`p${index}`, `第${index}条`, '正文')),
            embed: async (_model, texts) => {
                embedded += texts.length;
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => null,
            saveIndex: async () => undefined,
        });
        try {
            void reader.warm().catch(() => undefined);
            reader.pause();
            await flushPromises();
            expect(embedded).toBe(0);
            expect(reader.progress().phase).toBe('paused');
            expect(await reader.search('猫', 10, new AbortController().signal)).toEqual([]);
            reader.resume();
            await reader.warm();
            expect(embedded).toBe(40);
            expect(reader.progress().phase).toBe('ready');
        } finally {
            reader.dispose();
        }
    });

    it('user pauses an index that has already finished then the row keeps the finished state', async () => {
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => [item('a', '养猫', '猫粮怎么选')],
            embed: async (_model, texts) => texts.map(() => [1, 0]),
            loadIndex: async () => null,
            saveIndex: async () => undefined,
        });
        try {
            await reader.warm();
            expect(reader.progress().phase).toBe('ready');

            // A finished index has no unfinished work, so a pause must not park it.
            reader.pause();
            expect(reader.progress().phase).toBe('ready');

            reader.resume();
            await flushPromises();
            expect(reader.progress().phase).toBe('ready');
        } finally {
            reader.dispose();
        }
    });

    it('user pauses while the last write of a build is still landing then resume finishes it', async () => {
        const landing = deferred<void>();
        const corpus = Array.from({ length: 16 }, (_, index) =>
            item(`c${index}`, `第${index}条`, '正文')
        );
        let embedded = 0;
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => corpus,
            embed: async (_model, texts) => {
                embedded += texts.length;
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => null,
            saveIndex: async () => {
                await landing.promise;
            },
        });
        try {
            const warming = reader.warm().catch(() => undefined);
            await flushPromises();
            expect(embedded).toBe(16);

            reader.pause();
            expect(reader.progress().phase).toBe('paused');
            reader.resume();
            landing.resolve();
            await warming;
            await reader.warm();
            expect(reader.progress().phase).toBe('ready');
            // Nothing is stored by this fixture, so the resumed generation embeds again.
            expect(embedded).toBe(32);
        } finally {
            landing.resolve();
            reader.dispose();
        }
    });

    it('user pauses while a build waits behind a query then no further inference starts', async () => {
        const queryGate = deferred<void>();
        const batchGate = deferred<void>();
        const embedded: number[] = [];
        let holdFirstBatch = false;
        let corpus = Array.from({ length: 4 }, (_, index) =>
            item(`s${index}`, `短${index}`, '正文')
        );
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => corpus,
            embed: async (_model, texts) => {
                embedded.push(texts.length);
                if (texts.length === 1) await queryGate.promise;
                else if (holdFirstBatch) await batchGate.promise;
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => null,
            saveIndex: async () => undefined,
        });
        try {
            await reader.warm();
            expect(reader.progress().phase).toBe('ready');

            corpus = Array.from({ length: 40 }, (_, index) =>
                item(`c${index}`, `第${index}条`, '正文')
            );
            holdFirstBatch = true;
            reader.invalidate('model');
            await flushPromises();
            const searching = reader.search('猫', 10, new AbortController().signal);
            holdFirstBatch = false;
            batchGate.resolve();
            await flushPromises();
            // The build is parked behind the query now, so the pause lands inside that wait.
            reader.pause();
            queryGate.resolve();
            await searching;
            await flushPromises();
            expect(embedded).toEqual([4, 16, 1]);
            expect(reader.progress().phase).toBe('paused');

            reader.resume();
            await reader.warm();
            expect(reader.progress().phase).toBe('ready');
        } finally {
            queryGate.resolve();
            batchGate.resolve();
            reader.dispose();
        }
    });

    it('user closes the search surface while a build waits behind a query then nothing keeps inferring', async () => {
        const queryGate = deferred<void>();
        const batchGate = deferred<void>();
        const embedded: number[] = [];
        let holdFirstBatch = false;
        let corpus = Array.from({ length: 4 }, (_, index) =>
            item(`s${index}`, `短${index}`, '正文')
        );
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => corpus,
            embed: async (_model, texts) => {
                embedded.push(texts.length);
                if (texts.length === 1) await queryGate.promise;
                else if (holdFirstBatch) await batchGate.promise;
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => null,
            saveIndex: async () => undefined,
        });
        try {
            await reader.warm();
            corpus = Array.from({ length: 40 }, (_, index) =>
                item(`c${index}`, `第${index}条`, '正文')
            );
            holdFirstBatch = true;
            reader.invalidate('model');
            await flushPromises();
            const searching = reader.search('猫', 10, new AbortController().signal);
            holdFirstBatch = false;
            batchGate.resolve();
            await flushPromises();

            reader.dispose();
            queryGate.resolve();
            await searching;
            await flushPromises();
            expect(embedded).toEqual([4, 16, 1]);
        } finally {
            queryGate.resolve();
            batchGate.resolve();
            reader.dispose();
        }
    });

    it('user restarts an interrupted build and only the missing chunks are embedded', async () => {
        const items = Array.from({ length: 40 }, (_, index) =>
            item(`p${index}`, `第${index}条`, '正文')
        );
        let stored: Uint8Array | null = null;
        let calls = 0;
        const interrupted = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => items,
            embed: async (_model, texts) => {
                calls += 1;
                if (calls > 1) throw new Error('model unavailable');
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => stored,
            saveIndex: async (_model, index) => {
                stored = encodeKnowledgeSemanticIndex(index);
            },
        });
        await interrupted.warm().catch(() => undefined);
        expect(interrupted.progress().phase).toBe('failed');
        expect(decodeKnowledgeSemanticIndex(stored!).chunks.length).toBe(16);
        interrupted.dispose();

        const embedded: number[] = [];
        const resumed = createKnowledgeSemanticReader({
            resolveModelId: async () => 'granite-97m',
            listItems: async () => items,
            embed: async (_model, texts) => {
                embedded.push(texts.length);
                return texts.map(() => [1, 0]);
            },
            loadIndex: async () => stored,
            saveIndex: async (_model, index) => {
                stored = encodeKnowledgeSemanticIndex(index);
            },
        });
        await resumed.warm();
        expect(embedded.reduce((left, right) => left + right, 0)).toBe(24);
        expect(decodeKnowledgeSemanticIndex(stored!).chunks.length).toBe(40);
        resumed.dispose();
    });

    it('user switches models and keeps the old pairing until the new index is ready', async () => {
        let modelId = 'granite-97m';
        let gate = deferred<void>();
        let gateCorpus = false;
        const queryModels: string[] = [];
        const stored = new Map<string, Uint8Array>();
        const reader = createKnowledgeSemanticReader({
            resolveModelId: async () => modelId,
            listItems: async () => [item('a', '养猫', '猫粮怎么选')],
            embed: async (model, texts) => {
                if (texts[0] === '猫') {
                    queryModels.push(model);
                } else if (gateCorpus) {
                    gateCorpus = false;
                    await gate.promise;
                }
                return texts.map(() => [1, 0]);
            },
            loadIndex: async (model) => stored.get(model) ?? null,
            saveIndex: async (model, index) => {
                stored.set(model, encodeKnowledgeSemanticIndex(index));
            },
        });
        try {
            await reader.warm();
            gate = deferred();
            gateCorpus = true;
            modelId = 'harrier-0.6b';
            reader.invalidate('model');
            await flushPromises();
            const duringSwitch = await reader.search('猫', 10, new AbortController().signal);
            expect(duringSwitch.map((entry) => entry.id)).toEqual(['a']);
            expect(queryModels.at(-1)).toBe('granite-97m');
            gate.resolve();
            await reader.warm();
            const afterSwitch = await reader.search('猫', 10, new AbortController().signal);
            expect(afterSwitch.map((entry) => entry.id)).toEqual(['a']);
            expect(queryModels.at(-1)).toBe('harrier-0.6b');
            expect(reader.progress().modelId).toBe('harrier-0.6b');
        } finally {
            gate.resolve();
            reader.dispose();
        }
    });
});

describe('given the library changes while the finished index is still being written', () => {
    type LastWriteEdit = [string, (saved: KnowledgeItemSnapshot) => KnowledgeItemSnapshot, number];
    const edits: LastWriteEdit[] = [
        ['the title', (saved) => ({ ...saved, title: '养猫指南' }), 2],
        ['the open link', (saved) => ({ ...saved, open_url: 'https://linux.do/p/1' }), 1],
        ['the note', (saved) => ({ ...saved, body: '', note: saved.body }), 1],
    ];
    it.each(edits)(
        'user edits %s before the last write lands then only the new index is served',
        async (_name, edit, expectedEmbeds) => {
            const landing = deferred<void>();
            const saved = item('a', '养猫', '猫粮怎么选');
            let items = [saved];
            let stored: Uint8Array | null = null;
            let embedded = 0;
            const phases: string[] = [];
            const reader = createKnowledgeSemanticReader({
                resolveModelId: async () => 'granite-97m',
                listItems: async () => items,
                embed: async (_model, texts) => {
                    embedded += texts.length;
                    return texts.map(() => [1, 0]);
                },
                loadIndex: async () => stored,
                saveIndex: async (_model, index) => {
                    // The write of the round that is about to be judged stale is held open.
                    if (index.chunks.length) await landing.promise;
                    stored = encodeKnowledgeSemanticIndex(index);
                },
            });
            const stop = subscribeKnowledgeIndex((progress) => phases.push(progress.phase));
            try {
                const warming = reader.warm().catch(() => undefined);
                await flushPromises();
                expect(phases).toEqual(['building']);

                items = [edit(saved)];
                landing.resolve();
                await warming;
                expect(phases).toEqual(['building', 'building', 'ready']);
                expect(embedded).toBe(expectedEmbeds);

                const entries = await reader.search('猫粮', 5, new AbortController().signal);
                expect(entries[0]).toMatchObject({
                    title: items[0]!.title,
                    openUrl: items[0]!.open_url,
                    match: { field: items[0]!.note ? 'note' : 'body' },
                });
            } finally {
                landing.resolve();
                stop();
                reader.dispose();
            }
        }
    );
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

/** A port that records its inputs and returns a vector identifying the input it came from. */
function counted() {
    const inputs: string[] = [];
    const port = {
        async embed(texts: readonly string[]) {
            inputs.push(...texts);
            return texts.map((text) => [
                [...text].length,
                [...text].reduce((total, one) => total + (one.codePointAt(0) ?? 0), 0),
            ]);
        },
    };
    return { inputs, port };
}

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

    it('user keeps a cache whose fingerprint describes other text then the chunk embeds again', async () => {
        const corpus = [item('a', '养猫', '猫粮怎么选')];
        const first = await buildKnowledgeSemanticIndex('granite-97m', corpus, embedder);
        const edited = [item('a', '养猫', '猫砂多久换一次')];
        const editedText = `养猫\n\n猫砂多久换一次`;
        // The cached fingerprint describes the new text while the cached text is the old one.
        const cached = {
            ...first,
            chunks: first.chunks.map((chunk) => ({
                ...chunk,
                fingerprint: knowledgeFingerprint(editedText),
            })),
        };
        const inputs: string[] = [];
        const second = await buildKnowledgeSemanticIndex(
            'granite-97m',
            edited,
            {
                async embed(texts) {
                    inputs.push(...texts);
                    return texts.map(() => [1, 0]);
                },
            },
            undefined,
            cached
        );
        expect(inputs).toEqual([editedText]);
        expect(second.chunks[0]?.text).toBe(editedText);
    });

    it('user keeps a cache whose text matches even when its fingerprint is wrong', async () => {
        const corpus = [item('a', '养猫', '猫粮怎么选')];
        const first = await buildKnowledgeSemanticIndex('granite-97m', corpus, embedder);
        const cached = {
            ...first,
            chunks: first.chunks.map((chunk) => ({ ...chunk, fingerprint: 'stale' })),
        };
        const inputs: string[] = [];
        const second = await buildKnowledgeSemanticIndex(
            'granite-97m',
            corpus,
            {
                async embed(texts) {
                    inputs.push(...texts);
                    return texts.map(() => [1, 0]);
                },
            },
            undefined,
            cached
        );
        expect(inputs).toEqual([]);
        expect(second.chunks.map((chunk) => chunk.vector)).toEqual(
            first.chunks.map((chunk) => chunk.vector)
        );
    });

    it('user rebuilds from a cache whose chunks share one fingerprint and keeps each chunk its vector', async () => {
        const corpus = [item('a', '宠物', '猫粮怎么选\n\n狗粮怎么选')];
        const first = await buildKnowledgeSemanticIndex('granite-97m', corpus, embedder);
        expect(first.chunks.map((chunk) => chunk.chunkIndex)).toEqual([0, 1]);
        // The cache claims one fingerprint for both texts; no real collision is being hunted.
        const cached = {
            ...first,
            chunks: first.chunks.map((chunk) => ({ ...chunk, fingerprint: 'same' })),
        };
        const inputs: string[] = [];
        const second = await buildKnowledgeSemanticIndex(
            'granite-97m',
            corpus,
            {
                async embed(texts) {
                    inputs.push(...texts);
                    return texts.map(() => [1, 0]);
                },
            },
            undefined,
            cached
        );
        expect(inputs).toEqual([]);
        expect(second.chunks.map((chunk) => chunk.vector)).toEqual(
            first.chunks.map((chunk) => chunk.vector)
        );
    });
});

describe('user edits saved text beside a passage whose own inference input is unchanged', () => {
    it('user adds a paragraph before an existing one when the index reopens then only the new part is embedded', async () => {
        const saved = item('a', '养猫', '甲段\n\n乙段');
        const firstRun = counted();
        const first = await buildKnowledgeSemanticIndex('granite-97m', [saved], firstRun.port);
        const run = counted();
        const second = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [{ ...saved, body: '新增段\n\n甲段\n\n乙段' }],
            run.port,
            undefined,
            first
        );
        expect(run.inputs).toEqual(['养猫\n\n新增段']);
        expect(second.chunks.map((chunk) => chunk.chunkIndex)).toEqual([0, 1, 2]);
        expect(second.chunks[1]?.vector).toEqual(first.chunks[0]?.vector);
        expect(second.chunks[2]?.vector).toEqual(first.chunks[1]?.vector);
    });

    it('user drops the first paragraph or moves it last when the rest keeps its text then nothing is embedded', async () => {
        const saved = item('a', '养猫', '甲段\n\n乙段\n\n丙段');
        const firstRun = counted();
        const first = await buildKnowledgeSemanticIndex('granite-97m', [saved], firstRun.port);
        const trimmedRun = counted();
        await buildKnowledgeSemanticIndex(
            'granite-97m',
            [{ ...saved, body: '乙段\n\n丙段' }],
            trimmedRun.port,
            undefined,
            first
        );
        expect(trimmedRun.inputs).toEqual([]);

        const movedRun = counted();
        const moved = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [{ ...saved, body: '丙段\n\n甲段\n\n乙段' }],
            movedRun.port,
            undefined,
            first
        );
        expect(movedRun.inputs).toEqual([]);
        expect(moved.chunks.map((chunk) => chunk.vector)).toEqual([
            first.chunks[2]?.vector,
            first.chunks[0]?.vector,
            first.chunks[1]?.vector,
        ]);
    });

    it('user lengthens an earlier paragraph when a later passage keeps its text then its range is the new one', async () => {
        const saved = { ...item('a', '养猫', '甲段\n\n乙段'), note: '笔记' };
        const firstRun = counted();
        const first = await buildKnowledgeSemanticIndex('granite-97m', [saved], firstRun.port);
        expect(first.chunks[1]?.start).toBe(4);
        const run = counted();
        const second = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [{ ...saved, body: '甲段加长\n\n乙段' }],
            run.port,
            undefined,
            first
        );
        expect(run.inputs).toEqual(['养猫\n\n甲段加长']);
        expect(second.chunks[1]?.text).toBe('养猫\n\n乙段');
        expect(second.chunks[1]?.start).toBe(6);
        expect(second.chunks[1]?.end).toBe(8);
        expect(second.chunks[1]?.vector).toEqual(first.chunks[1]?.vector);
    });

    it('user adds a body paragraph when the note takes another chunk number then its vector still answers', async () => {
        const saved = { ...item('a', '养猫', '甲段'), note: '笔记' };
        const firstRun = counted();
        const first = await buildKnowledgeSemanticIndex('granite-97m', [saved], firstRun.port);
        const run = counted();
        const second = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [{ ...saved, body: '甲段\n\n丙段' }],
            run.port,
            undefined,
            first
        );
        expect(run.inputs).toEqual(['养猫\n\n丙段']);
        expect(first.chunks.at(-1)?.chunkIndex).toBe(1);
        expect(second.chunks.at(-1)?.chunkIndex).toBe(2);
        expect(second.chunks.at(-1)?.field).toBe('note');
        expect(second.chunks.at(-1)?.vector).toEqual(first.chunks.at(-1)?.vector);
    });

    it('user moves a passage from the body to the note when its whole input is the same then its vector stays', async () => {
        const saved = item('a', '养猫', '甲段\n\n乙段');
        const firstRun = counted();
        const first = await buildKnowledgeSemanticIndex('granite-97m', [saved], firstRun.port);
        const run = counted();
        const second = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [{ ...saved, body: '甲段', note: '乙段' }],
            run.port,
            undefined,
            first
        );
        expect(run.inputs).toEqual([]);
        const moved = second.chunks.find((chunk) => chunk.text === '养猫\n\n乙段');
        expect(moved?.field).toBe('note');
        expect(moved?.start).toBe(0);
        expect(moved?.end).toBe(2);
        expect(moved?.vector).toEqual(first.chunks[1]?.vector);
    });

    it('user saves the same passage twice beside a same-length different one then no vector is borrowed', async () => {
        const run = counted();
        const index = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [item('a', '养猫', '甲段\n\n甲段\n\n乙段')],
            run.port
        );
        expect(run.inputs).toEqual(['养猫\n\n甲段', '养猫\n\n甲段', '养猫\n\n乙段']);
        expect(index.chunks[0]?.vector).toEqual(index.chunks[1]?.vector);
        expect(index.chunks[2]?.vector).not.toEqual(index.chunks[0]?.vector);
    });

    it('user switches the model when the passages are unchanged then every input is embedded again', async () => {
        const saved = item('a', '养猫', '甲段\n\n乙段');
        const firstRun = counted();
        const first = await buildKnowledgeSemanticIndex('granite-97m', [saved], firstRun.port);
        const run = counted();
        await buildKnowledgeSemanticIndex('other-model', [saved], run.port, undefined, first);
        expect(run.inputs).toEqual(['养猫\n\n甲段', '养猫\n\n乙段']);
    });
});

describe('user compares a saved index with the library before serving it', () => {
    it('an index of the current library passes and one holding an extra or edited passage does not', async () => {
        const corpus = [item('a', '养猫', '猫粮怎么选'), item('b', '养狗', '狗粮怎么选')];
        const index = await buildKnowledgeSemanticIndex(
            'granite-97m',
            corpus,
            embedder,
            () => '2026-12-01T00:00:00.000Z'
        );
        expect(knowledgeIndexMatchesCorpus(index, corpus)).toBe(true);
        expect(knowledgeIndexMatchesCorpus(index, [corpus[0]!])).toBe(false);
        const edited = [item('a', '养猫', '猫粮怎么选以及多久换一次'), corpus[1]!];
        expect(knowledgeIndexMatchesCorpus(index, edited)).toBe(false);
    });

    it('the same passage moved from the body to the note is not the passage on disk', async () => {
        const saved = item('a', '养猫', '猫粮怎么选');
        const index = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [saved],
            embedder,
            () => '2026-12-01T00:00:00.000Z'
        );
        expect(index.chunks[0]?.field).toBe('body');
        // The fingerprint is equal under another field, so it alone would highlight an empty body.
        const moved = { ...saved, body: '', note: '猫粮怎么选' };
        expect(knowledgeIndexMatchesCorpus(index, [moved])).toBe(false);
    });

    it('a chunk counted twice beside a missing one is not a match', async () => {
        const corpus = [item('a', '养猫', '猫粮怎么选'), item('b', '养狗', '狗粮怎么选')];
        const index = await buildKnowledgeSemanticIndex(
            'granite-97m',
            corpus,
            embedder,
            () => '2026-12-01T00:00:00.000Z'
        );
        const doubled = [index.chunks[0]!, index.chunks[0]!];
        expect(knowledgeIndexMatchesCorpus({ ...index, chunks: doubled }, corpus)).toBe(false);
    });

    it('a passage whose saved link or title differs from the library is not a match', async () => {
        const saved = item('a', '养猫', '猫粮怎么选');
        const index = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [saved],
            embedder,
            () => '2026-12-01T00:00:00.000Z'
        );
        const reopened = { ...saved, open_url: 'https://linux.do/p/1' };
        expect(knowledgeIndexMatchesCorpus(index, [reopened])).toBe(false);
        expect(knowledgeIndexMatchesCorpus(index, [{ ...saved, title: '养猫指南' }])).toBe(false);
    });
});
