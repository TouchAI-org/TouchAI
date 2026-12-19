import { describe, expect, it } from 'vitest';

import { createSearchHost, type FileSearchReader } from '@/modules/search';

const file: FileSearchReader = {
    async searchShortcuts() {
        return {
            shortcuts: [],
            files: [{ name: '桌面搜索.md', path: 'D:\\文档\\桌面搜索.md', source: 'file' }],
            total_files: 1,
            total_results: 1,
            next_offset: 1,
        };
    },
};

const saved = {
    id: 'kb-1',
    title: '如何在低配电脑上跑本地模型',
    openUrl: 'https://linux.do/t/topic/1234/5',
    siteInstance: 'linux.do',
    savedAt: '2026-11-30 10:00:00',
};

describe('user searches files and saved knowledge in one window', () => {
    it('user sees the file first and the saved item next in the same result list', async () => {
        const host = createSearchHost({
            files: file,
            openFile: async () => undefined,
            knowledge: {
                async search() {
                    return [saved];
                },
            },
        });
        const session = host.api.openFileSession();
        try {
            await session.search({ query: '搜索', intent: 'launcher' });
            expect(session.snapshot.items.map(({ result }) => result.kind)).toEqual([
                'file',
                'knowledge',
            ]);
            expect(
                session.snapshot.providers.find((provider) => provider.providerId === 'knowledge')
                    ?.totals
            ).toEqual({ knowledge: 1 });
        } finally {
            session.dispose();
            host.dispose();
        }
    });

    it('user still sees saved knowledge when no file matches', async () => {
        const host = createSearchHost({
            files: {
                async searchShortcuts() {
                    return {
                        shortcuts: [],
                        files: [],
                        total_files: 0,
                        total_results: 0,
                        next_offset: 0,
                    };
                },
            },
            openFile: async () => undefined,
            knowledge: {
                async search() {
                    return [saved];
                },
            },
        });
        const session = host.api.openFileSession();
        try {
            await session.search({ query: '本地模型', intent: 'launcher' });
            expect(session.snapshot.items.map(({ result }) => result.id)).toEqual(['kb-1']);
            expect(session.snapshot.items[0]?.result.group).toBe('knowledge');
        } finally {
            session.dispose();
            host.dispose();
        }
    });
});

describe('user edits or deletes a saved item through the search host', () => {
    const full = {
        ...saved,
        author: null,
        body: null,
        note: null,
        contentHash: null,
        coverage: 'full' as const,
        selectorKind: 'post',
        selectorValue: '12',
    };

    it('user gets the note write back exactly as the service answered it', async () => {
        const calls: unknown[][] = [];
        const host = createSearchHost({
            files: file,
            openFile: async () => undefined,
            updateKnowledgeNote: async (...args) => {
                calls.push(args);
                return { status: 'updated', item: { ...full, note: '回家再读' } };
            },
        });
        try {
            const result = await host.api.updateKnowledgeNote('kb-1', '回家再读', '旧的');
            expect(result).toMatchObject({ status: 'updated', item: { note: '回家再读' } });
            expect(calls).toEqual([['kb-1', '回家再读', '旧的']]);
        } finally {
            host.dispose();
        }
    });

    it('user keeps the blank and padding they typed as the compare value', async () => {
        const tokens: (string | null)[] = [];
        const notes: (string | null)[] = [];
        const padding = ' \n先看结论\n ';
        const host = createSearchHost({
            files: file,
            openFile: async () => undefined,
            updateKnowledgeNote: async (_id, note, expectedNote) => {
                notes.push(note);
                tokens.push(expectedNote);
                return { status: 'unavailable' };
            },
        });
        try {
            for (const expected of [null, '', ' ', ' \n\t ']) {
                await host.api.updateKnowledgeNote('kb-1', padding, expected);
            }
            expect(tokens).toEqual([null, '', ' ', ' \n\t ']);
            expect(notes).toEqual([padding, padding, padding, padding]);
        } finally {
            host.dispose();
        }
    });

    it('user sees the conflict answer carry the stored version of the item', async () => {
        const host = createSearchHost({
            files: file,
            openFile: async () => undefined,
            updateKnowledgeNote: async () => ({
                status: 'conflict',
                item: { ...full, note: '别人改过的' },
            }),
        });
        try {
            expect(await host.api.updateKnowledgeNote('kb-1', '我的', '过期的')).toMatchObject({
                status: 'conflict',
                item: { note: '别人改过的' },
            });
        } finally {
            host.dispose();
        }
    });

    it.each([true, false])(
        'user learns whether the deletion reached the item (removed %s)',
        async (removed) => {
            const ids: string[] = [];
            const host = createSearchHost({
                files: file,
                openFile: async () => undefined,
                removeKnowledge: async (id) => {
                    ids.push(id);
                    return removed;
                },
            });
            try {
                expect(await host.api.removeKnowledge('kb-1')).toBe(removed);
                expect(ids).toEqual(['kb-1']);
            } finally {
                host.dispose();
            }
        }
    );

    it('user gets a capability error when the host has no knowledge write ports', async () => {
        const host = createSearchHost({ files: file, openFile: async () => undefined });
        try {
            await expect(host.api.updateKnowledgeNote('kb-1', 'a', null)).rejects.toThrow(
                'SEARCH_CAPABILITY_UNAVAILABLE'
            );
            await expect(host.api.removeKnowledge('kb-1')).rejects.toThrow(
                'SEARCH_CAPABILITY_UNAVAILABLE'
            );
        } finally {
            host.dispose();
        }
    });

    it('user gets nothing from a host that is already gone', async () => {
        const host = createSearchHost({
            files: file,
            openFile: async () => undefined,
            updateKnowledgeNote: async () => ({ status: 'updated', item: full }),
            removeKnowledge: async () => true,
        });
        host.dispose();
        await expect(host.api.updateKnowledgeNote('kb-1', 'a', null)).rejects.toThrow(
            'SEARCH_HOST_UNAVAILABLE'
        );
        await expect(host.api.removeKnowledge('kb-1')).rejects.toThrow('SEARCH_HOST_UNAVAILABLE');
    });

    it('user sees a service failure reach them instead of a quiet no-op', async () => {
        const host = createSearchHost({
            files: file,
            openFile: async () => undefined,
            updateKnowledgeNote: async () => {
                throw new Error('database is busy');
            },
            removeKnowledge: async () => {
                throw new Error('database is busy');
            },
        });
        try {
            await expect(host.api.updateKnowledgeNote('kb-1', 'a', null)).rejects.toThrow(
                'database is busy'
            );
            await expect(host.api.removeKnowledge('kb-1')).rejects.toThrow('database is busy');
        } finally {
            host.dispose();
        }
    });
});

describe('user opens a saved item inside the search window', () => {
    it('user gets the saved title, source and body without a second site request', async () => {
        const host = createSearchHost({
            files: file,
            openFile: async () => undefined,
            readKnowledge: async (id) => ({
                id,
                title: saved.title,
                openUrl: saved.openUrl,
                siteInstance: saved.siteInstance,
                author: '林川',
                body: '只改提醒时间，并不意味着又收藏了一条新回复。',
                note: null,
                contentHash: null,
                coverage: 'full',
                selectorKind: 'post',
                selectorValue: '12',
                savedAt: saved.savedAt,
            }),
        });
        try {
            const item = await host.api.readKnowledge('kb-1');
            expect(item).toMatchObject({
                id: 'kb-1',
                title: saved.title,
                openUrl: saved.openUrl,
                body: '只改提醒时间，并不意味着又收藏了一条新回复。',
            });
        } finally {
            host.dispose();
        }
    });
});
