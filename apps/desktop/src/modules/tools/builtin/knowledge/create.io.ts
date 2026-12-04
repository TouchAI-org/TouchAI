// Copyright (c) 2026. 千诚. Licensed under GPL v3

import {
    type BaseBuiltInToolExecutionContext,
    BuiltInTool,
    type BuiltInToolConversationSemantic,
    type BuiltInToolExecutionResult,
    type BuiltInToolGroup,
} from '../../contracts/builtin';
import type { ToolMessages } from '../../contracts/host';
import { parseToolArguments } from '../../execution/schema';
import {
    KNOWLEDGE_DEFAULT_LIMIT,
    KNOWLEDGE_MAX_READ_CHARS,
    KNOWLEDGE_TOOL_DESCRIPTION,
    KNOWLEDGE_TOOL_INPUT_SCHEMA,
    KNOWLEDGE_TOOL_NAME,
    knowledgeArgsSchema,
} from './constants';

export interface KnowledgeToolItem {
    id: string;
    title: string;
    openUrl: string;
    siteInstance: string;
    author: string | null;
    body: string | null;
}

export interface KnowledgeToolCapability {
    search(query: string, limit: number): Promise<KnowledgeToolItem[]>;
    read(id: string): Promise<KnowledgeToolItem | null>;
}

/**
 * Read-only knowledge access. The tool cannot save, edit or delete; the setting which
 * enables it is the user's permission boundary, checked again by the registry.
 */
export function createKnowledgeTools(input: {
    messages: ToolMessages;
    knowledge: KnowledgeToolCapability;
}): BuiltInToolGroup {
    const tt = input.messages.tt.bind(input.messages);

    class KnowledgeTool extends BuiltInTool<Record<string, never>> {
        readonly id = 'knowledge' as const;
        readonly displayName = KNOWLEDGE_TOOL_NAME;
        readonly description = KNOWLEDGE_TOOL_DESCRIPTION;
        readonly inputSchema = KNOWLEDGE_TOOL_INPUT_SCHEMA;
        readonly defaultConfig = {};
        readonly defaultEnabled = false;

        override async execute(
            args: Record<string, unknown>,
            _config: Record<string, never>,
            context: BaseBuiltInToolExecutionContext
        ): Promise<BuiltInToolExecutionResult> {
            try {
                const request = parseToolArguments('Knowledge', knowledgeArgsSchema, args);
                context.signal?.throwIfAborted();
                if (request.action === 'search') {
                    const limit = request.limit ?? KNOWLEDGE_DEFAULT_LIMIT;
                    const items = await input.knowledge.search(request.query ?? '', limit);
                    context.signal?.throwIfAborted();
                    if (!items.length) {
                        return {
                            result: tt('没有找到可用的资料。'),
                            isError: false,
                            status: 'success',
                        };
                    }
                    return {
                        result: [
                            tt('知识库搜索结果'),
                            ...items.map((item, index) =>
                                [
                                    `${index + 1}. ${item.title}`,
                                    `id: ${item.id}`,
                                    `${tt('来源')}: ${item.siteInstance}`,
                                    `${tt('作者')}: ${item.author ?? tt('未知')}`,
                                    `${tt('出处')}: ${item.openUrl}`,
                                ].join('\n')
                            ),
                            tt('只读工具：不会保存、修改或删除资料。'),
                        ].join('\n\n'),
                        isError: false,
                        status: 'success',
                    };
                }

                if (!request.id) {
                    return {
                        result: tt('读取资料需要 id。'),
                        isError: true,
                        status: 'error',
                        errorMessage: 'missing-id',
                    };
                }
                const item = await input.knowledge.read(request.id);
                context.signal?.throwIfAborted();
                if (!item) {
                    return {
                        result: tt('这条资料不存在或已不可用。'),
                        isError: true,
                        status: 'error',
                        errorMessage: 'not-found',
                    };
                }
                const body = item.body ?? '';
                const offset = request.offset ?? 0;
                const slice = body.slice(offset, offset + KNOWLEDGE_MAX_READ_CHARS);
                const nextOffset =
                    offset + slice.length < body.length ? offset + slice.length : null;
                return {
                    result: [
                        item.title,
                        `id: ${item.id}`,
                        `${tt('来源')}: ${item.siteInstance}`,
                        `${tt('作者')}: ${item.author ?? tt('未知')}`,
                        `${tt('出处')}: ${item.openUrl}`,
                        '',
                        slice || tt('未保存原文。'),
                        nextOffset === null ? '' : `nextOffset: ${nextOffset}`,
                    ]
                        .filter((line) => line !== '')
                        .join('\n'),
                    isError: false,
                    status: 'success',
                };
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : String(error);
                return { result: errorMessage, isError: true, status: 'error', errorMessage };
            }
        }

        override buildConversationSemantic(
            args: Record<string, unknown>
        ): BuiltInToolConversationSemantic {
            const query = typeof args.query === 'string' ? args.query.trim() : '';
            return {
                action: args.action === 'read' ? 'read' : 'search',
                target: query || tt('知识库'),
            };
        }
    }

    return [new KnowledgeTool()];
}
