// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { persistMiniappResult } from '@database/queries/miniapps';
import equal from 'fast-deep-equal';
import { z } from 'zod';

import { AppEvent, eventService } from '@/app/workflows/windows/events';
import { miniappRuntime } from '@/modules/miniapps';
import { log } from '@/platform/diagnostics/index';
import { miniapps } from '@/platform/native/miniapps';
import type { MiniappReference } from '@/types/miniapp/conversation';
import { MiniappContractError } from '@/types/miniapp/errors';
import {
    miniappResultSchema,
    parseMiniappResultReceipt,
    parseMiniappResults,
} from '@/types/miniapp/results';

async function changed(sessionId: number) {
    try {
        await eventService.emit(AppEvent.MINIAPP_CONVERSATION_CHANGED, { sessionId });
    } catch {
        log.warn('[Miniapp] Result saved; live refresh failed');
    }
}

export async function reconcileMiniappResults(partId: number, reference: MiniappReference) {
    const stored = parseMiniappResults(await miniapps.listResults(partId));
    if (!equal(stored.reference, reference)) throw new MiniappContractError('INVALID_SNAPSHOT');
    let sessionId: number | undefined;
    for (const result of stored.results) {
        const saved = await persistMiniappResult(partId, { reference, result });
        if (saved.inserted) sessionId = saved.sessionId;
    }
    if (sessionId !== undefined) await changed(sessionId);
}

export async function requestMiniappConversation(
    partId: number,
    reference: MiniappReference,
    view: { readonly nonce: string },
    message: unknown
) {
    const response = await miniappRuntime.request(view, message);
    if (
        !message ||
        typeof message !== 'object' ||
        !('method' in message) ||
        message.method !== 'conversation.publish'
    )
        return response;
    const envelope = z
        .object({
            channel: z.literal('touchai-miniapp'),
            nonce: z.literal(view.nonce),
            type: z.literal('response'),
            id: z.string().uuid(),
            ok: z.boolean(),
            value: z.unknown().optional(),
            code: z.string().optional(),
        })
        .strict()
        .parse(response);
    if (!('id' in message) || envelope.id !== message.id)
        throw new MiniappContractError('INVALID_SNAPSHOT');
    if (!envelope.ok) return response;
    const receipt = parseMiniappResultReceipt(envelope.value);
    const input = z
        .object({ submissionId: z.string().uuid(), text: miniappResultSchema.shape.text })
        .strict()
        .safeParse('params' in message ? message.params : undefined);
    if (
        !input.success ||
        !equal(receipt.reference, reference) ||
        input.data.submissionId !== receipt.result.submissionId ||
        input.data.text !== receipt.result.text
    )
        return { ...envelope, value: undefined, ok: false, code: 'INVALID_SNAPSHOT' };
    try {
        const saved = await persistMiniappResult(partId, receipt);
        if (saved.inserted) await changed(saved.sessionId);
        return {
            ...envelope,
            value: { saved: true, submissionId: receipt.result.submissionId, partId: saved.partId },
        };
    } catch {
        return { ...envelope, value: undefined, ok: false, code: 'RESULT_PROJECTION_FAILED' };
    }
}
