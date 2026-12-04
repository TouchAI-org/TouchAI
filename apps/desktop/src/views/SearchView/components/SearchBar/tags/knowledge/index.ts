/**
 * 知识库引用标签。
 * 引用固定在保存时的条目、内容指纹与原文范围上；发送时展开为原句、署名和出处，
 * 不随搜索结果或分段变化悄悄替换。
 */

import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { TextSelection } from '@tiptap/pm/state';
import { VueNodeViewRenderer } from '@tiptap/vue-3';
import type { Component } from 'vue';

import { appendTagSeparator, createSearchTagNode, createTagCloseButton } from '../factory';
import { registerSearchTag } from '../registry';
import KnowledgeTagView from './KnowledgeTagView.vue';

export const KNOWLEDGE_TAG_NODE = 'knowledgeTag';

export interface KnowledgeCitationAttrs {
    itemId: string;
    title: string;
    siteInstance: string;
    author: string | null;
    openUrl: string;
    excerpt: string;
    contentHash: string | null;
    /** The stored field the excerpt came from. */
    field: 'body' | 'note';
    /** Unicode code point offsets into the saved body or note. */
    start: number;
    end: number;
    selectorKind: string | null;
    selectorValue: string | null;
}

interface InsertRange {
    from: number;
    to: number;
    /** The live token the range was measured from; a changed token refuses the insert. */
    token?: string;
}

/** One plain-text projection used when the draft is sent or copied out. */
export function knowledgeCitationText(attrs: KnowledgeCitationAttrs): string {
    const attribution = [attrs.siteInstance, attrs.author, attrs.title]
        .filter((value): value is string => Boolean(value && value.trim()))
        .join(' · ');
    const excerpt = (attrs.excerpt ?? '').trim() || '（仅保存了出处，没有可引用原文）';
    return `\n〔引用资料 · ${attribution}〕\n${excerpt}\n出处：${attrs.openUrl}\n`;
}

const KnowledgeTagNode = createSearchTagNode({
    name: KNOWLEDGE_TAG_NODE,
    kind: 'knowledge',
    parseTag: 'span[data-knowledge-tag]',
    addAttributes() {
        return {
            itemId: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-knowledge-item'),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-item': String(attributes.itemId ?? ''),
                }),
            },
            title: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-knowledge-title'),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-title': String(attributes.title ?? ''),
                }),
            },
            siteInstance: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-knowledge-site'),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-site': String(attributes.siteInstance ?? ''),
                }),
            },
            author: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-knowledge-author'),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-author': String(attributes.author ?? ''),
                }),
            },
            openUrl: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-knowledge-url'),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-url': String(attributes.openUrl ?? ''),
                }),
            },
            excerpt: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-knowledge-excerpt'),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-excerpt': String(attributes.excerpt ?? ''),
                }),
            },
            contentHash: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-knowledge-hash'),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-hash': String(attributes.contentHash ?? ''),
                }),
            },
            field: {
                default: 'body',
                parseHTML: (element: HTMLElement) =>
                    element.getAttribute('data-knowledge-field') || 'body',
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-field': attributes.field === 'note' ? 'note' : 'body',
                }),
            },
            start: {
                default: 0,
                parseHTML: (element: HTMLElement) =>
                    Number(element.getAttribute('data-knowledge-start') ?? 0),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-start': String(attributes.start ?? 0),
                }),
            },
            end: {
                default: 0,
                parseHTML: (element: HTMLElement) =>
                    Number(element.getAttribute('data-knowledge-end') ?? 0),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-end': String(attributes.end ?? 0),
                }),
            },
            selectorKind: {
                default: null,
                parseHTML: (element: HTMLElement) =>
                    element.getAttribute('data-knowledge-selector-kind'),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-selector-kind': String(attributes.selectorKind ?? ''),
                }),
            },
            selectorValue: {
                default: null,
                parseHTML: (element: HTMLElement) =>
                    element.getAttribute('data-knowledge-selector-value'),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-knowledge-selector-value': String(attributes.selectorValue ?? ''),
                }),
            },
        };
    },
    getRootAttributes(HTMLAttributes) {
        return {
            'data-knowledge-tag': '',
            'aria-label': HTMLAttributes['data-knowledge-title'] || '',
        };
    },
    renderChildren(HTMLAttributes) {
        return [
            ['span', { class: 'search-tag-icon search-tag-icon--knowledge' }, '“'],
            [
                'span',
                { class: 'search-tag-label search-tag-label--knowledge' },
                HTMLAttributes['data-knowledge-title'] || '',
            ],
            createTagCloseButton('knowledge'),
        ];
    },
    addNodeView: () => VueNodeViewRenderer(KnowledgeTagView as Component),
});

/**
 * Insert one citation in a single transaction. A live `@` token is replaced; otherwise
 * the node lands at the caret. The surrounding text and one undo stay intact.
 */
export function insertKnowledgeTag(
    editor: Editor,
    attrs: KnowledgeCitationAttrs,
    range?: InsertRange
): boolean {
    return editor
        .chain()
        .focus()
        .command(({ tr, state }: { tr: Transaction; state: EditorState }) => {
            const type = state.schema.nodes[KNOWLEDGE_TAG_NODE];
            if (!type) return false;

            const { from, to, empty } = state.selection;
            const start = range?.from ?? from;
            const end = range?.to ?? to;
            if (start < 1 || end > state.doc.content.size || start > end) return false;
            if (!range && !empty) return false;
            if (range?.token && state.doc.textBetween(start, end, '\n', '\ufffc') !== range.token)
                return false;

            const node = type.create(attrs);
            closeHistory(tr);
            tr.replaceWith(start, end, node);
            const cursor = appendTagSeparator(tr, start + node.nodeSize);
            tr.setSelection(TextSelection.create(tr.doc, cursor));
            return true;
        })
        .run();
}

export function getKnowledgeCitations(editor: Editor): KnowledgeCitationAttrs[] {
    const citations: KnowledgeCitationAttrs[] = [];
    editor.state.doc.descendants((node: PmNode) => {
        if (node.type.name !== KNOWLEDGE_TAG_NODE) return true;
        citations.push({
            itemId: String(node.attrs.itemId ?? ''),
            title: String(node.attrs.title ?? ''),
            siteInstance: String(node.attrs.siteInstance ?? ''),
            author: node.attrs.author ? String(node.attrs.author) : null,
            openUrl: String(node.attrs.openUrl ?? ''),
            excerpt: String(node.attrs.excerpt ?? ''),
            contentHash: node.attrs.contentHash ? String(node.attrs.contentHash) : null,
            field: node.attrs.field === 'note' ? 'note' : 'body',
            start: Number(node.attrs.start ?? 0),
            end: Number(node.attrs.end ?? 0),
            selectorKind: node.attrs.selectorKind ? String(node.attrs.selectorKind) : null,
            selectorValue: node.attrs.selectorValue ? String(node.attrs.selectorValue) : null,
        });
        return true;
    });
    return citations;
}

registerSearchTag({
    name: KNOWLEDGE_TAG_NODE,
    kind: 'knowledge',
    node: KnowledgeTagNode,
    collectNodeId: (pmNode) =>
        pmNode.type.name === KNOWLEDGE_TAG_NODE ? String(pmNode.attrs.itemId ?? '') || null : null,
    getText: (pmNode) =>
        pmNode.type.name === KNOWLEDGE_TAG_NODE
            ? knowledgeCitationText(pmNode.attrs as KnowledgeCitationAttrs)
            : null,
});
