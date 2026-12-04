import { describe, expect, it } from 'vitest';

import {
    chunkKnowledgeItem,
    fuseKnowledgeRanks,
    knowledgeFingerprint,
} from '@/modules/knowledge/indexing';

describe('user indexes one saved item', () => {
    it('user gets paragraph chunks that point back into the saved body and note', () => {
        const body = '第一段。\n\n第二段比较长。\n\n';
        const chunks = chunkKnowledgeItem({ id: 'kb-1', body, note: '我的笔记' }, 8);

        expect(chunks.map((chunk) => chunk.field)).toEqual(['body', 'body', 'note']);
        for (const chunk of chunks) {
            const source = chunk.field === 'body' ? body : '我的笔记';
            expect(source.slice(chunk.start, chunk.end)).toBe(chunk.text);
        }
    });

    it('user does not get a chunk for an empty save', () => {
        expect(chunkKnowledgeItem({ id: 'kb-1', body: null, note: '   ' })).toEqual([]);
    });

    it('user gets the same fingerprint for the same text and a different one after an edit', () => {
        expect(knowledgeFingerprint('提醒时间')).toBe(knowledgeFingerprint('提醒时间'));
        expect(knowledgeFingerprint('提醒时间')).not.toBe(knowledgeFingerprint('提醒时间。'));
    });
});

describe('user combines keyword and semantic results', () => {
    it('user keeps an item found by both paths above one found by only one', () => {
        expect(fuseKnowledgeRanks(['a', 'b'], ['b', 'a'])).toEqual(['a', 'b']);
        expect(fuseKnowledgeRanks(['a'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
    });

    it('user gets a deterministic order for equal scores', () => {
        expect(fuseKnowledgeRanks(['a', 'b'], [])).toEqual(['a', 'b']);
        expect(fuseKnowledgeRanks([], ['b', 'a'])).toEqual(['b', 'a']);
    });
});
