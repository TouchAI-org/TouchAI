import { describe, expect, it } from 'vitest';

import { findKnowledgeMatch } from '@/modules/knowledge/indexing';
import {
    knowledgeMatchExcerpt,
    knowledgeMatchParts,
    knowledgeTextLength,
    type KnowledgeTextMatch,
    knowledgeTextSlice,
} from '@/modules/search';

const body = '第一段引子。\n\n提醒时间并不等于新增书签 😀。\n\n第三段补完。';

describe('user locates a keyword hit in saved knowledge', () => {
    it('user gets code point offsets that survive emoji and CJK text', () => {
        const match = findKnowledgeMatch(body, null, '新增书签 😀');

        expect(match?.field).toBe('body');
        expect(match && knowledgeTextSlice(body, match.start, match.end)).toBe('新增书签 😀');
        expect(match && match.end - match.start).toBe(knowledgeTextLength('新增书签 😀'));
    });

    it('user finds a case-insensitive hit without shifting the stored offsets', () => {
        const ascii = 'First line.\n\nSecond LINE has the answer.';
        const match = findKnowledgeMatch(ascii, null, 'second line');

        expect(match && knowledgeTextSlice(ascii, match.start, match.end)).toBe('Second LINE');
    });

    it('user gets no match when only the title or author mentions the words', () => {
        expect(findKnowledgeMatch('正文没有这段。', null, '标题')).toBeNull();
    });
});

describe('user reads the passage around one hit', () => {
    it('user gets the paragraph around the hit and the text outside it', () => {
        const match: KnowledgeTextMatch = {
            field: 'body',
            start: knowledgeTextLength('第一段引子。\n\n'),
            end: knowledgeTextLength('第一段引子。\n\n提醒时间'),
            source: 'lexical',
        };

        const excerpt = knowledgeMatchExcerpt(body, match);
        const parts = knowledgeMatchParts(body, match);

        expect(excerpt?.text).toBe('提醒时间并不等于新增书签 😀。');
        expect(parts?.hit).toBe('提醒时间');
        expect(parts?.before.endsWith('第一段引子。\n\n')).toBe(true);
        expect(parts?.after.startsWith('并不等于新增书签 😀。')).toBe(true);
    });

    it('user gets no highlight when the match belongs to another saved field', () => {
        const match: KnowledgeTextMatch = {
            field: 'note',
            start: 0,
            end: 2,
            source: 'lexical',
        };

        expect(knowledgeMatchParts(body, match, 'body')).toBeNull();
    });
});
