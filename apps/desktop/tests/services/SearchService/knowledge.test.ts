import { describe, expect, it, vi } from 'vitest';

import { createKnowledgeSearchProvider, toKnowledgeSearchResult } from '@/modules/search';

const entry = {
    id: 'kb-1',
    title: '如何在低配电脑上跑本地模型',
    openUrl: 'https://linux.do/t/topic/1234/5',
    siteInstance: 'linux.do',
    savedAt: '2026-11-30 10:00:00',
};

describe('user searches one knowledge item beside files', () => {
    it('user sees the saved title, source URL and identity in one result row', async () => {
        const provider = createKnowledgeSearchProvider({
            async search() {
                return [entry];
            },
        });

        const page = await provider.search({
            query: '本地模型',
            intent: 'launcher',
            limit: 20,
            epoch: 1,
            signal: new AbortController().signal,
        });

        expect(page.items).toHaveLength(1);
        expect(page.items[0]).toMatchObject({
            id: 'kb-1',
            kind: 'knowledge',
            group: 'knowledge',
            label: '如何在低配电脑上跑本地模型',
            description: 'https://linux.do/t/topic/1234/5',
            primaryAction: { kind: 'knowledge.open', itemId: 'kb-1' },
            completionAction: { kind: 'knowledge.reference', itemId: 'kb-1' },
        });
        expect(page.totals).toEqual({ knowledge: 1 });
    });

    it('user sends the trimmed query and keeps the host limit', async () => {
        const search = vi.fn(async () => [entry]);
        const provider = createKnowledgeSearchProvider({ search });

        await provider.search({
            query: '  本地模型  ',
            intent: 'launcher',
            limit: 7,
            epoch: 1,
            signal: new AbortController().signal,
        });

        expect(search).toHaveBeenCalledWith('本地模型', 7, expect.any(AbortSignal));
    });

    it('user sees no rows when the query is cancelled before the reader starts', async () => {
        const search = vi.fn(async () => [entry]);
        const provider = createKnowledgeSearchProvider({ search });
        const controller = new AbortController();
        controller.abort();

        const page = await provider.search({
            query: '本地模型',
            intent: 'launcher',
            limit: 20,
            epoch: 1,
            signal: controller.signal,
        });

        expect(page.items).toEqual([]);
        expect(search).not.toHaveBeenCalled();
    });
});

describe('user checks what a knowledge result exposes', () => {
    it('user gets no body or note in the row contract, only the search entry', () => {
        const result = toKnowledgeSearchResult(entry);

        expect(result.knowledge).toEqual(entry);
        expect(Object.keys(result)).not.toContain('body');
        expect(Object.keys(result)).not.toContain('note');
    });
});
