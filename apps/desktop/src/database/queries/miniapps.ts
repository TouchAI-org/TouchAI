// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { and, eq, sql } from 'drizzle-orm';
import equal from 'fast-deep-equal';

import { type MiniappReference, parseMiniappReference } from '@/types/miniapp/conversation';
import {
    miniappResultContent,
    type MiniappResultReceipt,
    parseMiniappResultReceipt,
} from '@/types/miniapp/results';

import { db } from '../index';
import { messageParts, messages, sessions } from '../schema';
import { appendMessagePart } from './messageParts';
import { createMessage } from './messages';
import { refreshSessionMetadata } from './sessions';

/** Native has durably written the checkpoint before this reference reaches SQLite. */
export async function persistMiniappReference(
    sessionId: number,
    candidate: MiniappReference
): Promise<number> {
    const reference = parseMiniappReference(candidate);
    if (!Number.isSafeInteger(sessionId) || sessionId < 1) throw new Error('CONVERSATION_REQUIRED');
    return db.transaction(async (transaction) => {
        const session = await transaction
            .select({ identity: sessions.session_id })
            .from(sessions)
            .where(eq(sessions.id, sessionId))
            .get();
        if (session?.identity !== reference.conversationId)
            throw new Error('CONVERSATION_REQUIRED');
        const previous = await transaction
            .select({
                id: sql<number>`${messageParts.id}`,
                data: sql<string>`${messageParts.data}`,
            })
            .from(messages)
            // The type index scans every conversation; retain session-first traversal
            // through the existing message index even before SQLite has statistics.
            .crossJoin(sql`${messageParts} indexed by message_parts_message_id_sort_order_idx`)
            .where(
                and(
                    eq(messageParts.message_id, messages.id),
                    eq(messages.session_id, sessionId),
                    eq(messageParts.type, 'miniapp'),
                    sql`json_extract(${messageParts.data}, '$.invocationId') = ${reference.invocationId}`
                )
            )
            .get();
        if (previous) {
            if (!equal(parseMiniappReference(JSON.parse(previous.data)), reference))
                throw new Error('INVOCATION_CONFLICT');
            return previous.id;
        }
        const summary = `${reference.title}\n${JSON.stringify(reference.parameters).slice(0, 2048)}`;
        const message = await createMessage(
            { session_id: sessionId, role: 'assistant' },
            transaction
        );
        // An ordinary text part preserves search, model context and older text-only exports.
        await appendMessagePart(message.id, { type: 'text', content: summary }, transaction);
        const part = await appendMessagePart(
            message.id,
            { type: 'miniapp', content: summary, data: JSON.stringify(reference) },
            transaction
        );
        await refreshSessionMetadata(sessionId, transaction);
        return part.id;
    });
}

/** Project a native-accepted result only beside its exact original reference. */
export async function persistMiniappResult(
    referencePartId: number,
    candidate: MiniappResultReceipt
) {
    const receipt = parseMiniappResultReceipt(candidate);
    if (!Number.isSafeInteger(referencePartId) || referencePartId < 1)
        throw new Error('INVALID_PARAMS');
    return db.transaction(async (transaction) => {
        const source = await transaction
            .select({
                data: messageParts.data,
                sortOrder: messageParts.sort_order,
                messageId: messages.id,
                sessionId: sessions.id,
                conversationId: sessions.session_id,
            })
            .from(messageParts)
            .innerJoin(messages, eq(messages.id, messageParts.message_id))
            .innerJoin(sessions, eq(sessions.id, messages.session_id))
            .where(
                and(
                    eq(messageParts.id, referencePartId),
                    eq(messageParts.type, 'miniapp'),
                    eq(messages.role, 'assistant')
                )
            )
            .get();
        if (
            !source ||
            source.conversationId !== receipt.reference.conversationId ||
            !equal(parseMiniappReference(JSON.parse(source.data)), receipt.reference)
        )
            throw new Error('CONVERSATION_REQUIRED');
        const provenance = {
            miniappResult: {
                formatVersion: 1,
                invocationId: receipt.reference.invocationId,
                submissionId: receipt.result.submissionId,
                checkpointId: receipt.result.checkpointId,
                sequence: receipt.result.sequence,
                appId: receipt.reference.appId,
                revisionId: receipt.reference.revisionId,
                instanceId: receipt.reference.instanceId,
            },
        };
        const content = miniappResultContent(receipt);
        const previous = await transaction
            .select()
            .from(messageParts)
            .where(
                and(
                    eq(messageParts.message_id, source.messageId),
                    eq(messageParts.type, 'text'),
                    sql`json_extract(${messageParts.data}, '$.miniappResult.submissionId') = ${receipt.result.submissionId}`
                )
            )
            .get();
        if (previous) {
            if (previous.content !== content || !equal(JSON.parse(previous.data), provenance))
                throw new Error('RESULT_CONFLICT');
            return { partId: previous.id, sessionId: source.sessionId, inserted: false };
        }
        // Native sequence preserves acceptance order even if projection finishes out of order.
        const part = await transaction
            .insert(messageParts)
            .values({
                message_id: source.messageId,
                sort_order: source.sortOrder + receipt.result.sequence,
                type: 'text',
                content,
                data: JSON.stringify(provenance),
            })
            .returning()
            .get();
        if (!part) throw new Error('RESULT_PROJECTION_FAILED');
        await refreshSessionMetadata(source.sessionId, transaction);
        return { partId: part.id, sessionId: source.sessionId, inserted: true };
    });
}
