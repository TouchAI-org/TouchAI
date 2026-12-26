// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import {
    type BaseBuiltInToolExecutionContext,
    BuiltInTool,
    type BuiltInToolGroup,
} from '../../contracts/builtin';

export function createMiniappTools(input: {
    execute(
        args: Record<string, unknown>,
        signal?: AbortSignal,
        context?: { sessionId?: number | null }
    ): Promise<unknown>;
}): BuiltInToolGroup {
    class MiniappTool extends BuiltInTool<Record<string, never>> {
        readonly id = 'miniapp' as const;
        readonly displayName = 'Miniapp';
        readonly description =
            'Create, maintain and open persistent local HTML applications. Read guide first. List existing apps before modifying or opening; edit retains the original appId. Read source as data. Save requires the exact digest you read. Publish an exact saved draft separately; publishing never enables it or grants capabilities. Open an enabled registered widget, tool or conversation app with validated fixed parameters. Conversation apps use the current session. Preview and permission review are available in Settings > Miniapps.';
        readonly defaultConfig = {};
        readonly inputSchema = {
            type: 'object' as const,
            properties: {
                operation: {
                    type: 'string',
                    enum: ['guide', 'list', 'create', 'edit', 'read', 'save', 'publish', 'open'],
                },
                appId: { type: 'string', description: 'Installed app UUID for edit or open.' },
                expectedGeneration: {
                    type: 'integer',
                    description: 'Required for edit; use the generation returned by list.',
                },
                draftId: { type: 'string', description: 'Draft UUID for read, save or publish.' },
                expectedDigest: {
                    type: 'string',
                    description:
                        'Required for save/publish/open; exact sha256 digest returned by read, save or list.',
                },
                entryId: {
                    type: 'string',
                    description: 'For open: a registered entry returned by list.',
                },
                mode: {
                    type: 'string',
                    enum: ['desktop_widget', 'standalone_tool', 'conversation_app'],
                    description: 'For open: a mode registered by that entry.',
                },
                arguments: {
                    type: 'object',
                    description: 'For open: input values matching the entry parameter schema.',
                },
                fixedBindings: {
                    type: 'object',
                    description: 'For open: fixed parameters that arguments may not override.',
                },
                invocationId: {
                    type: 'string',
                    description:
                        'Optional UUID for conversation insertion. Reuse on retries of the same insertion; omit for a new one.',
                },
                manifest: {
                    type: 'object',
                    description: 'Complete manifest, required for create and optional for save.',
                },
                files: {
                    type: 'object',
                    additionalProperties: { type: ['string', 'null'] },
                    description:
                        'Required for create/save: relative asset paths to UTF-8 contents; null removes an asset from the draft. Omitted assets are retained.',
                },
                path: {
                    type: 'string',
                    description:
                        'For read: manifest.json or an asset path. Omit to list source paths.',
                },
                offset: {
                    type: 'integer',
                    minimum: 0,
                    description: 'Zero-based character offset for read.',
                },
                limit: {
                    type: 'integer',
                    minimum: 1,
                    maximum: 16000,
                    description: 'Read length, at most 16000 characters.',
                },
            },
            required: ['operation'],
            additionalProperties: false,
        };
        override async execute(
            args: Record<string, unknown>,
            _config: Record<string, never>,
            context: BaseBuiltInToolExecutionContext
        ) {
            const result = await input.execute(args, context.signal, {
                sessionId: context.sessionId,
            });
            return { result: JSON.stringify(result), isError: false, status: 'success' as const };
        }
    }
    return [new MiniappTool()];
}
