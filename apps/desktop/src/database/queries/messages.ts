// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { and, asc, count, eq, gte, inArray, lt, notInArray, sql } from 'drizzle-orm';

import { storage } from '@/platform/native/storage';

import { type DatabaseExecutor, db } from '../index';
import { attachments, messageParts, messages } from '../schema';
import type { MessageCreateData, MessageEntity, MessagePartEntity } from '../types';
import { findAttachmentsByMessageIds, type MessageAttachmentRow } from './attachments';
import { findMessagePartsByMessageIds } from './messageParts';

/** A database message is returned once, with its ordered parts and resolved attachments. */
export interface MessageRow extends MessageEntity {
    parts: MessagePartEntity[];
    attachments: MessageAttachmentRow[];
}

/** 为一批消息补全 parts 与附件，避免逐条查询。 */
async function hydrateMessageRows(
    rows: MessageEntity[],
    database: DatabaseExecutor = db
): Promise<MessageRow[]> {
    const ids = rows.map((row) => row.id);
    const [parts, attachments] = await Promise.all([
        findMessagePartsByMessageIds(ids, database),
        findAttachmentsByMessageIds(ids, database),
    ]);
    const partsByMessage = new Map<number, MessagePartEntity[]>();
    for (const part of parts) {
        const current = partsByMessage.get(part.message_id);
        if (current) current.push(part);
        else partsByMessage.set(part.message_id, [part]);
    }
    const attachmentsByMessage = new Map<number, MessageAttachmentRow[]>();
    for (const attachment of attachments) {
        const current = attachmentsByMessage.get(attachment.message_id);
        if (current) current.push(attachment);
        else attachmentsByMessage.set(attachment.message_id, [attachment]);
    }
    return rows.map((row) => ({
        ...row,
        parts: partsByMessage.get(row.id) ?? [],
        attachments: attachmentsByMessage.get(row.id) ?? [],
    }));
}

export async function findMessagesBySessionId(
    sessionId: number,
    database: DatabaseExecutor = db
): Promise<MessageRow[]> {
    const rows = await database
        .select()
        .from(messages)
        .where(eq(messages.session_id, sessionId))
        .orderBy(asc(messages.id))
        .all();

    return hydrateMessageRows(rows, database);
}

const contextPartSelection = {
    type: messageParts.type,
    content: messageParts.content,
    data: messageParts.data,
    sort_order: messageParts.sort_order,
};

interface ContextMessageRow {
    id: number;
    role: MessageEntity['role'];
    parts: Pick<MessagePartEntity, keyof typeof contextPartSelection>[];
    attachments: MessageAttachmentRow[];
}

/** Read model context without transferring the usage and checkpoint parts used by history. */
export async function findContextMessageRows(
    sessionId: number,
    options: { firstId?: number; beforeId?: number; ids?: number[] } = {},
    database: DatabaseExecutor = db
): Promise<ContextMessageRow[]> {
    if (options.ids?.length === 0) return [];
    const rows = await database
        .select({
            id: messages.id,
            role: messages.role,
            part: contextPartSelection,
            attachment: {
                id: sql<number>`${attachments.id}`.as('resolved_attachment_id'),
                type: sql<MessageAttachmentRow['type']>`${attachments.type}`.as(
                    'resolved_attachment_type'
                ),
                hash: attachments.hash,
                original_name: attachments.original_name,
                mime_type: attachments.mime_type,
                size: attachments.size,
                created_at: attachments.created_at,
            },
            originPath: sql<string>`CASE WHEN ${attachments.id} IS NOT NULL
                THEN json_extract(${messageParts.data}, '$.originPath') END`.as('origin_path'),
            callId: sql<string | null>`CASE WHEN ${attachments.id} IS NOT NULL
                THEN json_extract(${messageParts.data}, '$.toolCallId') END`.as('tool_call_id'),
            toolKind: sql<string | null>`CASE WHEN ${attachments.id} IS NOT NULL
                THEN json_extract(${messageParts.data}, '$.toolKind') END`.as('tool_kind'),
        })
        .from(messages)
        .leftJoin(
            messageParts,
            and(
                eq(messageParts.message_id, messages.id),
                notInArray(messageParts.type, ['llm_call', 'context_compaction'])
            )
        )
        .leftJoin(
            attachments,
            and(eq(attachments.id, messageParts.attachment_id), eq(messageParts.type, 'attachment'))
        )
        .where(
            and(
                eq(messages.session_id, sessionId),
                options.firstId === undefined ? undefined : gte(messages.id, options.firstId),
                options.beforeId === undefined ? undefined : lt(messages.id, options.beforeId),
                options.ids === undefined ? undefined : inArray(messages.id, options.ids)
            )
        )
        .orderBy(asc(messages.id), asc(messageParts.sort_order), asc(messageParts.id))
        .all();

    const byId = new Map<number, ContextMessageRow>();
    for (const { id, role, part, attachment, originPath, callId, toolKind } of rows) {
        let row = byId.get(id);
        if (!row) byId.set(id, (row = { id, role, parts: [], attachments: [] }));
        if (part) {
            row.parts.push(part);
            if (attachment) {
                row.attachments.push({
                    ...attachment,
                    message_id: id,
                    sort_order: part.sort_order,
                    origin_path: originPath,
                    tool_call_id: callId,
                    tool_kind: toolKind,
                });
            }
        }
    }
    return [...byId.values()];
}

/** Read the stored parts and attachment ownership from one SQLite snapshot. */
export async function findContextMessageRow(
    sessionId: number,
    messageId: number,
    database: DatabaseExecutor = db
) {
    const rows = await database
        .select({
            id: messages.id,
            role: messages.role,
            created_at: messages.created_at,
            part: contextPartSelection,
            attachmentId: sql<number | null>`${attachments.id}`.as('resolved_attachment_id'),
            callId: sql<string | null>`CASE WHEN ${attachments.id} IS NOT NULL
                THEN json_extract(${messageParts.data}, '$.toolCallId') END`.as(
                'attachment_call_id'
            ),
        })
        .from(messages)
        .leftJoin(messageParts, eq(messageParts.message_id, messages.id))
        .leftJoin(attachments, eq(attachments.id, messageParts.attachment_id))
        .where(and(eq(messages.id, messageId), eq(messages.session_id, sessionId)))
        .orderBy(asc(messageParts.sort_order), asc(messageParts.id))
        .all();

    const first = rows[0];
    if (!first) return undefined;
    return {
        id: first.id,
        role: first.role,
        created_at: first.created_at,
        parts: rows.flatMap(({ part }) => (part ? [part] : [])),
        attachments: rows.flatMap(({ attachmentId, callId }) =>
            attachmentId === null ? [] : [{ id: attachmentId, tool_call_id: callId }]
        ),
    };
}

/**
 * 创建消息。
 *
 * @param data 消息初始数据。
 * @returns 新创建的消息记录。
 */
export const createMessage = async (
    data: MessageCreateData,
    database: DatabaseExecutor = db
): Promise<MessageEntity> => {
    const createdMessage = await database.insert(messages).values(data).returning().get();

    if (!createdMessage || createdMessage.id === undefined) {
        throw new Error('Failed to create message');
    }

    return createdMessage;
};

/** 更新消息身份；正文由 message_parts 保存。 */
export const updateMessage = async (
    messageId: number,
    patch: Partial<Pick<MessageEntity, 'role'>>,
    database: DatabaseExecutor = db
): Promise<void> => {
    await database
        .update(messages)
        .set({ ...patch, updated_at: sql`datetime('now')` })
        .where(eq(messages.id, messageId))
        .run();
};

/**
 * 统计所有消息数。
 *
 * @returns 当前数据库中的消息总数。
 */
export const countMessages = async (): Promise<number> => {
    const result = await db.select({ count: count() }).from(messages).get();

    return result?.count || 0;
};

/**
 * 删除所有消息。
 *
 * @returns 无。
 */
export const deleteAllMessages = async (): Promise<void> => {
    await storage.clearHistory('messages');
};
