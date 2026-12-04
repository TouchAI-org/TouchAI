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
