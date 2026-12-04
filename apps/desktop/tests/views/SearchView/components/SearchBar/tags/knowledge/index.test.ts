import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
    getKnowledgeCitations,
    insertKnowledgeTag,
    type KnowledgeCitationAttrs,
    knowledgeCitationText,
} from '@/views/SearchView/components/SearchBar/tags/knowledge';
import {
    createSearchEditorExtensions,
    getEditorText,
} from '@/views/SearchView/components/SearchBar/utils/tiptap';

const citation: KnowledgeCitationAttrs = {
    itemId: 'kb-1',
    title: '如何区分主题书签和回复书签',
    siteInstance: 'linux.do',
    author: '林川',
    openUrl: 'https://linux.do/t/1234/12',
    excerpt: '只改提醒时间，并不意味着又收藏了一条新回复。',
    contentHash: 'a'.repeat(64),
    field: 'body',
    start: 18,
    end: 46,
    selectorKind: 'quote',
    selectorValue: '只改提醒时间，并不意味着又收藏了一条新回复。',
};

let editor: Editor;
function open(text = '') {
    editor = new Editor({
        extensions: createSearchEditorExtensions({}),
        content: `<p>${text}</p>`,
    });
    return editor;
}
afterEach(() => {
    editor?.destroy();
});

describe('user references one saved passage in the draft', () => {
    it('user replaces the live @ token with the citation and keeps the text around it', () => {
        open('Before @lin after');
        editor.commands.setTextSelection(12);

        const inserted = insertKnowledgeTag(editor, citation, { from: 8, to: 12, token: '@lin' });

        expect(inserted).toBe(true);
        expect(getEditorText(editor)).toBe('Before ' + knowledgeCitationText(citation) + ' after');
        expect(getKnowledgeCitations(editor)).toEqual([citation]);
    });

    it('user gets the original sentence, author and source when the draft is sent', () => {
        const text = knowledgeCitationText(citation);

        expect(text).toContain('linux.do · 林川 · 如何区分主题书签和回复书签');
        expect(text).toContain('只改提醒时间，并不意味着又收藏了一条新回复。');
        expect(text).toContain('https://linux.do/t/1234/12');
    });

    it('user undoes one citation without losing the text on either side', () => {
        open('Before @lin after');
        editor.commands.setTextSelection(12);

        insertKnowledgeTag(editor, citation, { from: 8, to: 12, token: '@lin' });
        editor.commands.undo();

        expect(getEditorText(editor)).toBe('Before @lin after');
        expect(getKnowledgeCitations(editor)).toEqual([]);
    });

    it('user keeps the citation identity and saved range after copying the draft', () => {
        open('');
        expect(insertKnowledgeTag(editor, citation)).toBe(true);

        const html = editor.getHTML();
        expect(html).toContain('data-knowledge-title="如何区分主题书签和回复书签"');
        expect(html).toContain('>如何区分主题书签和回复书签<');
        editor.commands.setContent(html);

        expect(getKnowledgeCitations(editor)).toEqual([citation]);
    });

    it('user is refused when the draft changed after the search started', () => {
        open('Before @changed after');
        editor.commands.setTextSelection(12);

        insertKnowledgeTag(editor, citation, { from: 8, to: 12, token: '@lin' });

        expect(getEditorText(editor)).toBe('Before @changed after');
        expect(getKnowledgeCitations(editor)).toEqual([]);
    });
});
