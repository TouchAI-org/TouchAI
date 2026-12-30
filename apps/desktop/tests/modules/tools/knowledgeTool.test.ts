import { describe, expect, it, vi } from 'vitest';

import { createKnowledgeTools } from '@/modules/tools/builtin/knowledge/create.io';

const messages = {
    t: (key: string) => key,
    tt: (text: string) => text,
};

const item = {
    id: 'kb-1',
    title: '如何在低配电脑上跑本地模型',
    openUrl: 'https://linux.do/t/topic/1234/5',
    siteInstance: 'linux.do',
    author: '林川',
    body: '只改提醒时间，并不意味着又收藏了一条新回复。',
};

function context() {
    return { callId: 'call-1', iteration: 1 };
}

describe('user lets the agent search saved knowledge', () => {
    it('user can search and gets ids plus sources, never a write action', async () => {
        const search = vi.fn(async () => [item]);
        const [tool] = createKnowledgeTools({
            messages,
            knowledge: { search, read: async () => item },
        });

        expect(tool!.defaultEnabled).toBe(false);
        const result = await tool!.execute(
            { action: 'search', query: '提醒', limit: 5 },
            {},
            context()
        );

        expect(result.isError).toBe(false);
        expect(result.result).toContain('kb-1');
        expect(result.result).toContain('https://linux.do/t/topic/1234/5');
        expect(result.result).toContain('只读工具');
        expect(search).toHaveBeenCalledWith('提醒', 5);
    });

    it('user gets an empty answer rather than invented content', async () => {
        const [tool] = createKnowledgeTools({
            messages,
            knowledge: { search: async () => [], read: async () => null },
        });

        const result = await tool!.execute({ action: 'search', query: '不存在' }, {}, context());

        expect(result.isError).toBe(false);
        expect(result.result).toContain('没有找到');
    });
});

describe('user lets the agent read one saved item', () => {
    it('user gets at most the read window with a next offset', async () => {
        const [tool] = createKnowledgeTools({
            messages,
            knowledge: {
                search: async () => [],
                read: async () => ({ ...item, body: 'x'.repeat(5000) }),
            },
        });

        const result = await tool!.execute(
            { action: 'read', id: 'kb-1', offset: 0 },
            {},
            context()
        );

        expect(result.isError).toBe(false);
        expect(result.result).toContain('nextOffset: 4000');
        expect(result.result).not.toContain('x'.repeat(4001));
    });

    it('user is refused when the id is missing or the item is gone', async () => {
        const [tool] = createKnowledgeTools({
            messages,
            knowledge: { search: async () => [], read: async () => null },
        });

        const missing = await tool!.execute({ action: 'read' }, {}, context());
        const gone = await tool!.execute({ action: 'read', id: 'kb-404' }, {}, context());

        expect(missing.isError).toBe(true);
        expect(gone.isError).toBe(true);
        expect(gone.result).toContain('不存在');
    });
});
