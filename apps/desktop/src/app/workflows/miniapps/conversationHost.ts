// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { persistMiniappReference } from '@database/queries/miniapps';
import { listSessions } from '@database/queries/sessions';
import equal from 'fast-deep-equal';

import type { MiniappSearchInvocation } from '@/app/workflows/miniapps/contracts';
import { AppEvent, eventService } from '@/app/workflows/windows/events';
import type { MiniappInstalledApp } from '@/modules/miniapps';
import { createMiniappParameterResolver } from '@/modules/miniapps';
import { log } from '@/platform/diagnostics/index';
import { miniapps, type NativeMiniappSelectedFile } from '@/platform/native/miniapps';
import { parseMiniappReference } from '@/types/miniapp/conversation';
import { MiniappContractError } from '@/types/miniapp/errors';

export const miniappConversations = {
    async targets() {
        return (await listSessions({ limit: 1000 })).map((session) => ({
            id: session.id,
            title: session.title,
        }));
    },
    async insert(
        app: MiniappInstalledApp,
        entryId: string,
        sessionId: number,
        arguments_: unknown,
        fixedBindings: unknown,
        invocationId: string,
        activation?: {
            contributionId: string;
            input?: MiniappSearchInvocation['input'];
            selectedFiles?: readonly NativeMiniappSelectedFile[];
        }
    ) {
        const entry = app.package.manifest.contributes.entries.find((item) => item.id === entryId);
        if (!entry?.modes.conversation_app) throw new MiniappContractError('MODE_UNSUPPORTED');
        const parameters = createMiniappParameterResolver(
            entry.parameters ?? {
                schema: { type: 'object', properties: {}, additionalProperties: false },
            }
        )(arguments_, fixedBindings);
        const reference = parseMiniappReference(
            await miniapps.createConversation(
                sessionId,
                {
                    appId: app.record.appId,
                    revisionId: app.record.activeRevision,
                    entryId,
                    mode: 'conversation_app',
                    arguments: arguments_,
                    fixedBindings,
                    invocationId,
                    forceNew: false,
                    ...(activation
                        ? { contributionId: activation.contributionId, input: activation.input }
                        : {}),
                },
                activation?.selectedFiles
            )
        );
        if (
            reference.appId !== app.record.appId ||
            reference.revisionId !== app.record.activeRevision ||
            reference.entryId !== entryId ||
            reference.invocationId !== invocationId ||
            !equal(reference.parameters, parameters) ||
            !equal(reference.fixedBindings, fixedBindings)
        )
            throw new MiniappContractError('INVALID_SNAPSHOT');
        const partId = await persistMiniappReference(sessionId, reference);
        try {
            await eventService.emit(AppEvent.MINIAPP_CONVERSATION_CHANGED, { sessionId });
        } catch (error) {
            log.warn('[Miniapp] Conversation saved; live refresh failed', error);
        }
        return { partId, reference };
    },
};
